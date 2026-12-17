import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, type EnvState, type ErrorCode } from '@net-dojo/shared';
import { dataDir, findRepoRoot } from '../config/paths.js';
import {
  assertOwnedName,
  containerState,
  executeDocker,
  ProcessError,
  removeContainer,
  removeNetwork,
} from '../docker/index.js';
import { pinnedTtyd } from './ttyd.js';

export interface DindNames {
  container: string;
  network: string;
  volume: string;
}

export const DEFAULT_DIND_NAMES: DindNames = {
  container: 'net-dojo-dind',
  network: 'net-dojo-dind-net',
  volume: 'net-dojo-dind-cache',
};

export interface PinnedImageEntry {
  ref: string;
  digest: string;
  use: string[];
}

export interface EnsureDindOptions {
  /** Override pinned images map (e.g. for testing preload failure with a missing host image). */
  images?: Record<string, PinnedImageEntry>;
  /** Override ttyd context directory containing ttyd.sha256 (defaults to images/sandbox). */
  ttydContext?: string;
  /** Maximum time in ms to wait for `docker exec <container> docker info` to succeed. */
  readyTimeoutMs?: number;
}

export class DindError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DindError';
    this.code = code;
  }
}

const NO_SUCH = /\bNo such (container|object|network|volume)\b|\bnot found\b/i;
const DIND_READY_POLL_MS = 500;
const DIND_DEFAULT_READY_TIMEOUT_MS = 60_000;
const BUILTIN_DIND_NETWORKS = new Set(['bridge', 'host', 'none']);

/** Tracks the most recent preload/setup error per dind container name so `dindState` reports `error`. */
const dindErrors = new Map<string, string>();

export function resolveDindNames(names: Partial<DindNames> = {}): DindNames {
  const resolved: DindNames = {
    container: names.container ?? DEFAULT_DIND_NAMES.container,
    network: names.network ?? DEFAULT_DIND_NAMES.network,
    volume: names.volume ?? DEFAULT_DIND_NAMES.volume,
  };
  assertOwnedName(resolved.container);
  assertOwnedName(resolved.network);
  assertOwnedName(resolved.volume);
  return resolved;
}

export function readImagesLock(): Record<string, PinnedImageEntry> {
  const lockPath = path.join(findRepoRoot(), 'versions', 'images.lock.json');
  const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
    images: Record<string, PinnedImageEntry>;
  };
  return parsed.images;
}

async function ensureInternalNetwork(networkName: string): Promise<void> {
  assertOwnedName(networkName);
  try {
    const res = await executeDocker(
      ['network', 'inspect', '--format', '{{.Name}}\t{{.Internal}}', networkName],
      { timeoutMs: 15_000 },
    );
    const [gotName, internal] = res.stdout.trim().split('\t');
    if (gotName === networkName) {
      if (internal === 'true') return;
      await removeNetwork(networkName);
    }
  } catch (err) {
    if (!(err instanceof ProcessError && NO_SUCH.test(err.stderr))) throw err;
  }
  await executeDocker(['network', 'create', '--internal', networkName], { timeoutMs: 30_000 });
}

async function ensureVolume(volumeName: string): Promise<void> {
  assertOwnedName(volumeName);
  try {
    const res = await executeDocker(
      ['volume', 'inspect', '--format', '{{.Name}}', volumeName],
      { timeoutMs: 15_000 },
    );
    if (res.stdout.trim() === volumeName) return;
  } catch (err) {
    if (!(err instanceof ProcessError && NO_SUCH.test(err.stderr))) throw err;
  }
  await executeDocker(['volume', 'create', volumeName], { timeoutMs: 30_000 });
}

async function removeVolume(volumeName: string): Promise<void> {
  assertOwnedName(volumeName);
  try {
    const res = await executeDocker(
      ['volume', 'inspect', '--format', '{{.Name}}', volumeName],
      { timeoutMs: 15_000 },
    );
    if (res.stdout.trim() !== volumeName) return;
  } catch (err) {
    if (err instanceof ProcessError && NO_SUCH.test(err.stderr)) return;
    throw err;
  }
  await executeDocker(['volume', 'rm', volumeName], { timeoutMs: 60_000 });
}

async function waitForDindReady(container: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      await executeDocker(['exec', container, 'docker', 'info'], { timeoutMs: 10_000 });
      return;
    } catch (err) {
      if (Date.now() >= deadline) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(`Timed out waiting for dind daemon in ${container}: ${detail}`, { cause: err });
      }
      await new Promise((resolve) => setTimeout(resolve, DIND_READY_POLL_MS));
    }
  }
}

async function verifyAndLoadTtyd(ttydContext: string): Promise<Buffer> {
  try {
    return await pinnedTtyd(ttydContext);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/sha256 mismatch|ttyd\.sha256/i.test(msg)) {
      throw new DindError(ERROR_CODES.TOOL_CHECKSUM_MISMATCH, msg, { cause: err });
    }
    throw err;
  }
}

async function copyTtydIntoDind(container: string, ttydBuf: Buffer): Promise<void> {
  const baseDir = dataDir();
  fs.mkdirSync(baseDir, { recursive: true });
  const tmpFile = path.join(baseDir, `ttyd-${randomBytes(4).toString('hex')}`);
  fs.writeFileSync(tmpFile, ttydBuf, { mode: 0o755 });
  try {
    await executeDocker(['cp', tmpFile, `${container}:/usr/local/bin/ttyd`], { timeoutMs: 30_000 });
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

async function isImageInDind(container: string, ref: string): Promise<boolean> {
  try {
    await executeDocker(
      ['exec', container, 'docker', 'image', 'inspect', '--format', '{{.Id}}', ref],
      { timeoutMs: 15_000 },
    );
    return true;
  } catch {
    return false;
  }
}

async function preloadImageIntoDind(
  container: string,
  name: string,
  entry: PinnedImageEntry,
): Promise<void> {
  const refWithDigest = `${entry.ref}@${entry.digest}`;
  if (await isImageInDind(container, entry.ref)) return;

  const baseDir = dataDir();
  fs.mkdirSync(baseDir, { recursive: true });
  const tmpTar = path.join(baseDir, `preload-${randomBytes(4).toString('hex')}.tar`);
  const containerTar = '/net-dojo-preload.tar';

  try {
    await executeDocker(['save', '-o', tmpTar, refWithDigest], { timeoutMs: 120_000 });
    await executeDocker(['cp', tmpTar, `${container}:${containerTar}`], { timeoutMs: 120_000 });
    const loadRes = await executeDocker(['exec', container, 'docker', 'load', '-i', containerTar], {
      timeoutMs: 120_000,
    });
    const loadedMatch = /Loaded image(?:\s+ID)?:\s+(\S+)/i.exec(loadRes.stdout);
    if (loadedMatch?.[1] && loadedMatch[1] !== entry.ref) {
      await executeDocker(['exec', container, 'docker', 'tag', loadedMatch[1], entry.ref], {
        timeoutMs: 15_000,
      });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const msg = `Failed to preload image "${name}" (${refWithDigest}): ${detail}`;
    dindErrors.set(container, msg);
    throw new DindError(ERROR_CODES.IMAGE_PRELOAD_FAILED, msg, { cause: err });
  } finally {
    fs.rmSync(tmpTar, { force: true });
    await executeDocker(['exec', container, 'rm', '-f', containerTar], { timeoutMs: 15_000 }).catch(
      () => {},
    );
  }
}

/** Returns the current state of the Docker-in-Docker environment. */
export async function dindState(names?: Partial<DindNames>): Promise<EnvState> {
  const { container } = resolveDindNames(names);

  try {
    const res = await executeDocker(
      [
        'container',
        'inspect',
        '--format',
        '{{.Name}}\t{{.State.Running}}\t{{.Config.Image}}\t{{.State.StartedAt}}',
        container,
      ],
      { timeoutMs: 15_000 },
    );
    const [gotName, running, image, startedAt] = res.stdout.trim().split('\t');
    if (gotName !== `/${container}`) {
      dindErrors.delete(container);
      return { state: 'absent', imageTag: null, startedAt: null };
    }
    const imageTag = image || null;
    const parsedStartedAt =
      startedAt && startedAt !== '0001-01-01T00:00:00Z' ? startedAt : null;
    const errMsg = dindErrors.get(container);
    if (errMsg) {
      return {
        state: 'error',
        imageTag,
        startedAt: parsedStartedAt,
        error: errMsg.slice(0, 2000),
      };
    }
    return {
      state: running === 'true' ? 'running' : 'stopped',
      imageTag,
      startedAt: parsedStartedAt,
    };
  } catch (err) {
    if (err instanceof ProcessError && NO_SUCH.test(err.stderr)) {
      dindErrors.delete(container);
      return { state: 'absent', imageTag: null, startedAt: null };
    }
    throw err;
  }
}

/**
 * Idempotently ensures the dind network, volume, privileged container, ttyd binary and preloaded
 * module-11 images are present and ready.
 */
export async function ensureDind(
  names?: Partial<DindNames>,
  opts: EnsureDindOptions = {},
): Promise<void> {
  const resolved = resolveDindNames(names);
  const current = await dindState(resolved);
  if (current.state === 'running') {
    return;
  }

  const images = opts.images ?? readImagesLock();
  const dindEntry = images.dind;
  if (!dindEntry) {
    throw new Error('versions/images.lock.json is missing the "dind" entry');
  }
  const dindImage = `${dindEntry.ref}@${dindEntry.digest}`;
  const preloadEntries = Object.entries(images).filter(([, entry]) => entry.use.includes('dind'));

  // Verify ttyd sha256 before creating any network, volume or container (AC5).
  const ttydContext = opts.ttydContext ?? path.join(findRepoRoot(), 'images', 'sandbox');
  const ttydBuf = await verifyAndLoadTtyd(ttydContext);

  if (current.state === 'absent') {
    await ensureInternalNetwork(resolved.network);
    await ensureVolume(resolved.volume);
    await executeDocker(
      [
        'run',
        '-d',
        '--name',
        resolved.container,
        '--privileged',
        '--network',
        resolved.network,
        '-v',
        `${resolved.volume}:/var/lib/docker`,
        '--label',
        'net-dojo.managed=true',
        dindImage,
      ],
      { timeoutMs: 60_000 },
    );
  } else if ((await containerState(resolved.container)) === 'stopped') {
    await executeDocker(['start', resolved.container], { timeoutMs: 30_000 });
  }

  await waitForDindReady(resolved.container, opts.readyTimeoutMs ?? DIND_DEFAULT_READY_TIMEOUT_MS);
  await copyTtydIntoDind(resolved.container, ttydBuf);

  for (const [imgName, entry] of preloadEntries) {
    await preloadImageIntoDind(resolved.container, imgName, entry);
  }
  dindErrors.delete(resolved.container);
}

/**
 * Resets learner workload inside dind: removes all inner containers and non-default networks,
 * keeping preloaded images intact. Never uses `prune`.
 */
export async function resetDindWorkload(names?: Partial<DindNames>): Promise<void> {
  const { container } = resolveDindNames(names);

  const psRes = await executeDocker(['exec', container, 'docker', 'ps', '-aq'], {
    timeoutMs: 15_000,
  });
  const containerIds = psRes.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (containerIds.length > 0) {
    await executeDocker(['exec', container, 'docker', 'rm', '-f', ...containerIds], {
      timeoutMs: 60_000,
    });
  }

  const netRes = await executeDocker(
    ['exec', container, 'docker', 'network', 'ls', '--format', '{{.Name}}'],
    { timeoutMs: 15_000 },
  );
  const userNetworks = netRes.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((name) => name.length > 0 && !BUILTIN_DIND_NETWORKS.has(name));
  if (userNetworks.length > 0) {
    await executeDocker(['exec', container, 'docker', 'network', 'rm', ...userNetworks], {
      timeoutMs: 60_000,
    });
  }
}

/** Deletes the dind container, its internal network and its cache volume by exact name. */
export async function deleteDind(names?: Partial<DindNames>): Promise<void> {
  const { container, network, volume } = resolveDindNames(names);
  dindErrors.delete(container);
  await removeContainer(container);
  await removeNetwork(network);
  await removeVolume(volume);
}
