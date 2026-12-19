import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, type EnvState, type ErrorCode } from '@net-dojo/shared';
import { dataDir, findRepoRoot } from '../config/paths.js';
import {
  assertOwnedName,
  containerState,
  executeDocker,
  isDockerNotFound,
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
  /** Optional hook invoked right before `docker save` runs for a missing/mismatched image. */
  onPreloadSave?: (refWithDigest: string) => void;
}

export interface DindStateOptions {
  /** Override pinned images map when checking whether all dind images are present. */
  images?: Record<string, PinnedImageEntry>;
}

export class DindError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DindError';
    this.code = code;
  }
}

const DIND_READY_POLL_MS = 500;
const DIND_DEFAULT_READY_TIMEOUT_MS = 60_000;
const BUILTIN_DIND_NETWORKS = new Set(['bridge', 'host', 'none']);
const READY_MARKER_PATH = '/etc/net-dojo-ready';
const DIND_HEX_ID_RE = /^[0-9a-f]{12,64}$/;

/** Tracks the most recent setup/preload error per dind container name so `dindState` reports `error`. */
const dindErrors = new Map<string, string>();
/** Per-container promise chain serializing ensureDind, resetDindWorkload and deleteDind. */
const containerLocks = new Map<string, Promise<void>>();

async function withContainerLock<T>(container: string, fn: () => Promise<T>): Promise<T> {
  const prev = containerLocks.get(container) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(
    () => next,
    () => next,
  );
  containerLocks.set(container, tail);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (containerLocks.get(container) === tail) {
      containerLocks.delete(container);
    }
  }
}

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
    if (!(err instanceof ProcessError && isDockerNotFound(err.stderr, 'network', networkName))) throw err;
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
    if (!(err instanceof ProcessError && isDockerNotFound(err.stderr, 'volume', volumeName))) throw err;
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
    if (err instanceof ProcessError && isDockerNotFound(err.stderr, 'volume', volumeName)) return;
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
    if (/sha256 mismatch/i.test(msg)) {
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

async function getHostImageId(refWithDigest: string): Promise<string | null> {
  try {
    const res = await executeDocker(
      ['image', 'inspect', '--format', '{{.Id}}', refWithDigest],
      { timeoutMs: 15_000 },
    );
    return res.stdout.trim() || null;
  } catch {
    return null;
  }
}

async function getDindImageId(container: string, ref: string): Promise<string | null> {
  try {
    const res = await executeDocker(
      ['exec', container, 'docker', 'image', 'inspect', '--format', '{{.Id}}', ref],
      { timeoutMs: 15_000 },
    );
    return res.stdout.trim() || null;
  } catch {
    return null;
  }
}

async function preloadImageIntoDind(
  container: string,
  name: string,
  entry: PinnedImageEntry,
  onPreloadSave?: (refWithDigest: string) => void,
): Promise<void> {
  const refWithDigest = `${entry.ref}@${entry.digest}`;
  const dindId = await getDindImageId(container, entry.ref);
  if (dindId === entry.digest) return;
  const expectedId = await getHostImageId(refWithDigest);
  if (expectedId && dindId === expectedId) return;

  const baseDir = dataDir();
  fs.mkdirSync(baseDir, { recursive: true });
  const tmpTar = path.join(baseDir, `preload-${randomBytes(4).toString('hex')}.tar`);
  const containerTar = '/net-dojo-preload.tar';

  try {
    onPreloadSave?.(refWithDigest);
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
    const afterId = await getDindImageId(container, entry.ref);
    if (!afterId || (expectedId && afterId !== expectedId)) {
      throw new Error(`Image "${entry.ref}" is not present with expected digest after docker load`);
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

async function hasReadyMarker(container: string): Promise<boolean> {
  try {
    await executeDocker(['exec', container, 'test', '-f', READY_MARKER_PATH], { timeoutMs: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function hasAllDindImages(
  container: string,
  images: Record<string, PinnedImageEntry>,
): Promise<boolean> {
  for (const entry of Object.values(images)) {
    if (!entry.use.includes('dind')) continue;
    const id = await getDindImageId(container, entry.ref);
    if (!id || id !== entry.digest) return false;
  }
  return true;
}

type ContainerConfigStatus = 'ok' | 'drift' | 'unknown';

async function verifyContainerConfig(
  names: DindNames,
  expectedImage: string,
): Promise<ContainerConfigStatus> {
  try {
    const netRes = await executeDocker(
      ['network', 'inspect', '--format', '{{.Name}}\t{{.Internal}}', names.network],
      { timeoutMs: 15_000 },
    );
    const [netName, internal] = netRes.stdout.trim().split('\t');
    if (netName !== names.network || internal !== 'true') return 'drift';

    const inspectRes = await executeDocker(['container', 'inspect', names.container], {
      timeoutMs: 15_000,
    });
    const parsed = JSON.parse(inspectRes.stdout) as Array<{
      Config?: { Image?: string };
      HostConfig?: { Privileged?: boolean; NetworkMode?: string };
      Mounts?: Array<{ Type?: string; Name?: string; Destination?: string }>;
    }>;
    const c = parsed[0];
    if (!c) return 'drift';
    if (c.HostConfig?.Privileged !== true) return 'drift';
    if (c.HostConfig?.NetworkMode !== names.network) return 'drift';
    if (c.Config?.Image !== expectedImage) return 'drift';
    const mounts = c.Mounts ?? [];
    if (mounts.length !== 1) return 'drift';
    const m = mounts[0]!;
    if (m.Type !== 'volume' || m.Name !== names.volume || m.Destination !== '/var/lib/docker') {
      return 'drift';
    }
    return 'ok';
  } catch (err) {
    if (
      err instanceof ProcessError &&
      (isDockerNotFound(err.stderr, 'network', names.network) ||
        isDockerNotFound(err.stderr, 'container', names.container))
    ) {
      return 'drift';
    }
    return 'unknown';
  }
}

/** Returns the current state of the Docker-in-Docker environment. */
export async function dindState(
  names?: Partial<DindNames>,
  opts: DindStateOptions = {},
): Promise<EnvState> {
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
    if (running !== 'true') {
      return {
        state: 'stopped',
        imageTag,
        startedAt: parsedStartedAt,
      };
    }
    const ready = await hasReadyMarker(container);
    if (!ready) {
      return {
        state: 'creating',
        imageTag,
        startedAt: parsedStartedAt,
      };
    }
    const images = opts.images ?? readImagesLock();
    const allImages = await hasAllDindImages(container, images);
    return {
      state: allImages ? 'running' : 'creating',
      imageTag,
      startedAt: parsedStartedAt,
    };
  } catch (err) {
    if (err instanceof ProcessError && isDockerNotFound(err.stderr, 'container', container)) {
      dindErrors.delete(container);
      return { state: 'absent', imageTag: null, startedAt: null };
    }
    throw err;
  }
}

async function createDindContainer(resolved: DindNames, dindImage: string): Promise<void> {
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
  await withContainerLock(resolved.container, async () => {
    const images = opts.images ?? readImagesLock();
    const dindEntry = images.dind;
    if (!dindEntry) {
      throw new Error('versions/images.lock.json is missing the "dind" entry');
    }
    const dindImage = `${dindEntry.ref}@${dindEntry.digest}`;
    const current = await dindState(resolved, { images });
    if (current.state === 'running') {
      const configStatus = await verifyContainerConfig(resolved, dindImage);
      if (configStatus !== 'drift') {
        return;
      }
    }

    const preloadEntries = Object.entries(images).filter(([, entry]) => entry.use.includes('dind'));

    // Verify ttyd sha256 before creating any network, volume or container (AC5).
    const ttydContext = opts.ttydContext ?? path.join(findRepoRoot(), 'images', 'sandbox');
    const ttydBuf = await verifyAndLoadTtyd(ttydContext);

    if (current.state === 'absent') {
      await createDindContainer(resolved, dindImage);
    } else if ((await containerState(resolved.container)) === 'stopped') {
      const configStatus = await verifyContainerConfig(resolved, dindImage);
      if (configStatus === 'ok') {
        await executeDocker(['start', resolved.container], { timeoutMs: 30_000 });
      } else {
        await removeContainer(resolved.container);
        await createDindContainer(resolved, dindImage);
      }
    } else {
      const configStatus = await verifyContainerConfig(resolved, dindImage);
      if (configStatus === 'drift') {
        await removeContainer(resolved.container);
        await createDindContainer(resolved, dindImage);
      }
    }

    try {
      await waitForDindReady(resolved.container, opts.readyTimeoutMs ?? DIND_DEFAULT_READY_TIMEOUT_MS);
      await copyTtydIntoDind(resolved.container, ttydBuf);

      for (const [imgName, entry] of preloadEntries) {
        await preloadImageIntoDind(resolved.container, imgName, entry, opts.onPreloadSave);
      }
      await executeDocker(['exec', resolved.container, 'touch', READY_MARKER_PATH], {
        timeoutMs: 10_000,
      });
      dindErrors.delete(resolved.container);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      dindErrors.set(resolved.container, msg);
      throw err;
    }
  });
}

/**
 * Resets learner workload inside dind: removes all inner containers and non-default networks by ID,
 * keeping preloaded images intact. Never uses `prune` (even if a learner names a network `prune`).
 */
export async function resetDindWorkload(names?: Partial<DindNames>): Promise<void> {
  const { container } = resolveDindNames(names);
  await withContainerLock(container, async () => {
    const psRes = await executeDocker(['exec', container, 'docker', 'ps', '-aq'], {
      timeoutMs: 15_000,
    });
    const containerIds = psRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((id) => DIND_HEX_ID_RE.test(id));
    if (containerIds.length > 0) {
      await executeDocker(['exec', container, 'docker', 'rm', '-f', ...containerIds], {
        timeoutMs: 60_000,
      });
    }

    const netRes = await executeDocker(
      ['exec', container, 'docker', 'network', 'ls', '--format', '{{.ID}}\t{{.Name}}'],
      { timeoutMs: 15_000 },
    );
    const userNetworkIds = netRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split('\t'))
      .filter(
        ([id, name]) =>
          Boolean(id) && DIND_HEX_ID_RE.test(id!) && !BUILTIN_DIND_NETWORKS.has(name ?? ''),
      )
      .map(([id]) => id!);
    if (userNetworkIds.length > 0) {
      await executeDocker(['exec', container, 'docker', 'network', 'rm', ...userNetworkIds], {
        timeoutMs: 60_000,
      });
    }
  });
}

/** Deletes the dind container, its internal network and its cache volume by exact name. */
export async function deleteDind(names?: Partial<DindNames>): Promise<void> {
  const { container, network, volume } = resolveDindNames(names);
  await withContainerLock(container, async () => {
    dindErrors.delete(container);
    await removeContainer(container);
    await removeNetwork(network);
    await removeVolume(volume);
  });
}
