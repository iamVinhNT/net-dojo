import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { dataDir, findRepoRoot } from '../config/paths.js';
import {
  assertOwnedName,
  containerState,
  executeDocker,
  removeContainer,
  type ContainerState,
} from '../docker/index.js';
import { runStream } from '../tools/exec.js';
import { installTool, toolPath } from '../tools/index.js';
import { contextHash } from './sandbox-image.js';

export const WORKSTATION_IMAGE_REPO = 'net-dojo-workstation';
export const DEFAULT_WORKSTATION_CONTAINER = 'net-dojo-workstation';
export const DEFAULT_WORKSTATION_NETWORK = 'net-dojo-kind';
export const WORKSTATION_KUBECONFIG_MOUNT = '/etc/net-dojo/kubeconfig';
export const WORKSTATION_USER = '1000:1000';
export const WORKSTATION_IMAGE_TAG_FILE = 'workstation-image.tag';
export const PINNED_KUBECTL_VERSION = 'v1.37.0';
export const PINNED_TTYD_VERSION = 'v1.7.7';
export const ENVOY_GATEWAY_MANIFEST_NAME = 'envoy-gateway-install';
export const ENVOY_GATEWAY_MANIFEST_CONTAINER_PATH = '/usr/local/share/net-dojo/envoy-gateway-install.yaml';

const MAX_MANIFEST_BYTES = 50 * 1024 * 1024;
const MAX_MANIFEST_REDIRECTS = 5;
const MANIFEST_DOWNLOAD_TIMEOUT_MS = 120_000;

export interface ManifestLockEntry {
  url: string;
  sha256: string;
}

const ManifestLockEntrySchema = z.object({
  url: z.string().url(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

const ManifestsLockFileSchema = z.object({
  manifests: z.record(z.string(), ManifestLockEntrySchema),
});

export class ManifestChecksumMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestChecksumMismatchError';
  }
}

export function loadManifestLock(
  name: string = ENVOY_GATEWAY_MANIFEST_NAME,
  lockFilePath?: string,
): ManifestLockEntry {
  const file = lockFilePath ?? path.join(findRepoRoot(), 'versions', 'images.lock.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const parsed = ManifestsLockFileSchema.parse(raw);
  const entry = parsed.manifests[name];
  if (!entry) {
    throw new Error(`Manifest "${name}" is missing from ${file}`);
  }
  return entry;
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function downloadManifestBytes(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs: number = MANIFEST_DOWNLOAD_TIMEOUT_MS,
): Promise<Buffer> {
  const signal = AbortSignal.timeout(timeoutMs);
  let currentUrl = url;
  let redirects = 0;

  while (true) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:') {
      throw new Error(`Insecure manifest URL "${currentUrl}": must use https`);
    }

    const res = await fetchFn(currentUrl, {
      signal,
      redirect: 'manual',
      headers: { 'User-Agent': 'net-dojo/0.1.0 (Linux x86_64)' },
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      redirects += 1;
      if (redirects > MAX_MANIFEST_REDIRECTS) {
        throw new Error(`Too many redirects (>${MAX_MANIFEST_REDIRECTS}) downloading manifest`);
      }
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`Redirect HTTP ${res.status} missing Location header`);
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok) {
      throw new Error(`Failed to download manifest from ${currentUrl}: HTTP ${res.status} ${res.statusText}`);
    }

    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number.parseInt(contentLengthHeader, 10);
      if (!Number.isNaN(contentLength) && contentLength > MAX_MANIFEST_BYTES) {
        throw new Error(`Manifest download exceeds ${MAX_MANIFEST_BYTES} byte limit (${contentLength} bytes)`);
      }
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_MANIFEST_BYTES) {
      throw new Error(`Manifest download exceeds ${MAX_MANIFEST_BYTES} byte limit (${buf.byteLength} bytes)`);
    }
    return buf;
  }
}

export interface EnsureManifestOptions {
  dataDir?: string;
  lock?: ManifestLockEntry;
  imagesLockPath?: string;
  fetch?: typeof fetch;
  allowDownload?: boolean;
  onLog?: (msg: string) => void;
}

/**
 * Ensures the Envoy Gateway install manifest is cached under `.data/manifests/` and matches the
 * pinned sha256 in `versions/images.lock.json`. Fails before writing anything on sha256 mismatch.
 */
export async function ensureEnvoyGatewayManifest(options: EnsureManifestOptions = {}): Promise<string> {
  const baseDataDir = options.dataDir ?? dataDir();
  const lock = options.lock ?? loadManifestLock(ENVOY_GATEWAY_MANIFEST_NAME, options.imagesLockPath);
  const manifestDir = path.join(baseDataDir, 'manifests');
  const targetPath = path.join(manifestDir, `${ENVOY_GATEWAY_MANIFEST_NAME}.yaml`);

  if (fs.existsSync(targetPath)) {
    assertRegularFileNoSymlink(targetPath, 'Cached Envoy Gateway manifest');
    const actual = sha256File(targetPath);
    if (actual === lock.sha256) {
      return targetPath;
    }
    if (options.allowDownload === false && !options.fetch) {
      throw new ManifestChecksumMismatchError(
        `Checksum mismatch for cached ${ENVOY_GATEWAY_MANIFEST_NAME}: expected ${lock.sha256}, got ${actual}`,
      );
    }
  } else if (options.allowDownload === false && !options.fetch) {
    throw new Error(`Envoy Gateway manifest is missing at ${targetPath}`);
  }

  options.onLog?.(`Downloading ${ENVOY_GATEWAY_MANIFEST_NAME} manifest...`);
  const bytes = await downloadManifestBytes(lock.url, options.fetch ?? globalThis.fetch);
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  if (actual !== lock.sha256) {
    throw new ManifestChecksumMismatchError(
      `Checksum mismatch for ${ENVOY_GATEWAY_MANIFEST_NAME}: expected ${lock.sha256}, got ${actual}`,
    );
  }

  fs.mkdirSync(manifestDir, { recursive: true, mode: 0o755 });
  const tmp = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, bytes, { mode: 0o644 });
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }

  return targetPath;
}

const WORKSTATION_IMAGE_TAG_REGEX = /^net-dojo-workstation:[0-9a-f]{16}$/;
const KIND_NETWORK_RE = /^(net-dojo-kind|net-dojo-test-[a-z0-9][a-z0-9-]{0,40})$/;

function assertKindNetwork(network: string): void {
  assertOwnedName(network);
  if (!KIND_NETWORK_RE.test(network)) {
    throw new Error(
      `Invalid workstation network "${network}": must be net-dojo-kind or net-dojo-test-*`,
    );
  }
}
const ALLOWED_WORKSTATION_FILES = [
  'Dockerfile',
  'entrypoint.sh',
  '.bashrc',
  '.vimrc',
  '.tmux.conf',
] as const;

export function workstationImageTagPath(baseDataDir?: string): string {
  return path.join(baseDataDir ?? dataDir(), WORKSTATION_IMAGE_TAG_FILE);
}

export function readWorkstationImageTag(baseDataDir?: string): string {
  const tagPath = workstationImageTagPath(baseDataDir);
  if (!fs.existsSync(tagPath)) {
    throw new Error(`Workstation image tag is missing at ${tagPath}: build the workstation image first`);
  }
  const tag = fs.readFileSync(tagPath, 'utf8').trim();
  if (!WORKSTATION_IMAGE_TAG_REGEX.test(tag)) {
    throw new Error(
      `Invalid workstation image tag "${tag}" at ${tagPath}: expected net-dojo-workstation:<16-hex>`,
    );
  }
  return tag;
}

function writeTagFileAtomic(tagPath: string, tag: string): void {
  fs.mkdirSync(path.dirname(tagPath), { recursive: true });
  const tmp = `${tagPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, `${tag}\n`, { mode: 0o644 });
    fs.renameSync(tmp, tagPath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function assertRegularFileNoSymlink(filePath: string, label: string): void {
  let lstat: fs.Stats;
  try {
    lstat = fs.lstatSync(filePath);
  } catch {
    throw new Error(`${label} does not exist: "${filePath}"`);
  }
  if (lstat.isSymbolicLink()) {
    throw new Error(`${label} must not be a symbolic link: "${filePath}"`);
  }
  if (!lstat.isFile()) {
    throw new Error(`${label} is not a regular file: "${filePath}"`);
  }
}

function validateKubeconfigPath(kubeconfigPath: string): string {
  if (!kubeconfigPath || typeof kubeconfigPath !== 'string') {
    throw new Error('kubeconfigPath is required');
  }
  if (kubeconfigPath.includes(':') || kubeconfigPath.includes(',')) {
    throw new Error(`kubeconfigPath contains invalid characters (colon or comma): "${kubeconfigPath}"`);
  }
  for (let i = 0; i < kubeconfigPath.length; i++) {
    const code = kubeconfigPath.charCodeAt(i);
    if (code < 32 || code === 127) {
      throw new Error(`kubeconfigPath contains control characters: "${kubeconfigPath}"`);
    }
  }
  assertRegularFileNoSymlink(kubeconfigPath, 'kubeconfig');
  return fs.realpathSync(kubeconfigPath);
}

export interface BuildWorkstationOptions {
  force?: boolean;
  onLog?: (msg: string) => void;
  timeoutMs?: number;
  dataDir?: string;
  workstationDir?: string;
  installMissingTools?: boolean;
  toolResolver?: (tool: string, version: string) => string;
  manifestResolver?: () => string;
  manifestLock?: ManifestLockEntry;
  imagesLockPath?: string;
  fetch?: typeof fetch;
  buildImage?: (contextDir: string, tag: string) => Promise<void>;
}

export interface BuildWorkstationResult {
  tag: string;
  hash: string;
  built: boolean;
}

let workstationBuildMutex: Promise<void> = Promise.resolve();

async function withWorkstationLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = workstationBuildMutex;
  let release: () => void = () => {};
  workstationBuildMutex = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * Builds the workstation container image from a staging context containing the allow-listed
 * source files and pinned tools (`kubectl`, `ttyd`). Records the resulting tag in `.data/workstation-image.tag`.
 */
export function buildWorkstationImage(
  options: BuildWorkstationOptions = {},
): Promise<BuildWorkstationResult> {
  return withWorkstationLock(async () => {
    const log = options.onLog ?? (() => {});
    const workstationDir = options.workstationDir ?? path.join(findRepoRoot(), 'images', 'workstation');
    const baseDataDir = options.dataDir ?? dataDir();

    for (const filename of ALLOWED_WORKSTATION_FILES) {
      assertRegularFileNoSymlink(
        path.join(workstationDir, filename),
        `Workstation source file "${filename}"`,
      );
    }

    const shouldInstall = options.installMissingTools ?? true;
    const resolver = options.toolResolver ?? ((tool: string, version: string) => toolPath(tool, version));

    if (shouldInstall && !options.toolResolver) {
      await installTool({ tool: 'kubectl', version: PINNED_KUBECTL_VERSION });
      await installTool({ tool: 'ttyd', version: PINNED_TTYD_VERSION });
    }

    const kubectlBin = resolver('kubectl', PINNED_KUBECTL_VERSION);
    const ttydBin = resolver('ttyd', PINNED_TTYD_VERSION);
    assertRegularFileNoSymlink(kubectlBin, 'kubectl binary');
    assertRegularFileNoSymlink(ttydBin, 'ttyd binary');

    const manifestLock =
      options.manifestLock ?? loadManifestLock(ENVOY_GATEWAY_MANIFEST_NAME, options.imagesLockPath);
    let manifestPath: string;
    if (options.manifestResolver) {
      manifestPath = options.manifestResolver();
      assertRegularFileNoSymlink(manifestPath, 'Envoy Gateway manifest');
      const actual = sha256File(manifestPath);
      if (actual !== manifestLock.sha256) {
        throw new ManifestChecksumMismatchError(
          `Checksum mismatch for ${ENVOY_GATEWAY_MANIFEST_NAME}: expected ${manifestLock.sha256}, got ${actual}`,
        );
      }
    } else {
      manifestPath = await ensureEnvoyGatewayManifest({
        dataDir: baseDataDir,
        lock: manifestLock,
        fetch: options.fetch,
        allowDownload: shouldInstall,
        onLog: log,
      });
    }

    fs.mkdirSync(baseDataDir, { recursive: true });
    const staging = fs.mkdtempSync(path.join(baseDataDir, 'workstation-build-'));
    try {
      for (const filename of ALLOWED_WORKSTATION_FILES) {
        const src = path.join(workstationDir, filename);
        const dst = path.join(staging, filename);
        fs.copyFileSync(src, dst);
        fs.chmodSync(dst, fs.statSync(src).mode);
      }

      const binTargetDir = path.join(staging, 'bin');
      fs.mkdirSync(binTargetDir, { mode: 0o755 });
      fs.copyFileSync(kubectlBin, path.join(binTargetDir, 'kubectl'));
      fs.chmodSync(path.join(binTargetDir, 'kubectl'), 0o755);
      fs.copyFileSync(ttydBin, path.join(binTargetDir, 'ttyd'));
      fs.chmodSync(path.join(binTargetDir, 'ttyd'), 0o755);

      const manifestsTargetDir = path.join(staging, 'manifests');
      fs.mkdirSync(manifestsTargetDir, { mode: 0o755 });
      fs.copyFileSync(manifestPath, path.join(manifestsTargetDir, 'envoy-gateway-install.yaml'));
      fs.chmodSync(path.join(manifestsTargetDir, 'envoy-gateway-install.yaml'), 0o644);

      const hash = contextHash(staging);
      const tag = `${WORKSTATION_IMAGE_REPO}:${hash}`;

      let exists = false;
      if (!options.force) {
        try {
          await executeDocker(['image', 'inspect', '--format', '{{.Id}}', tag], {
            timeoutMs: 15_000,
          });
          exists = true;
        } catch {
          exists = false;
        }
      }

      if (!exists) {
        log(`Building workstation image ${tag}...`);
        if (options.buildImage) {
          await options.buildImage(staging, tag);
        } else {
          await runStream('docker', ['--context', 'default', 'build', '--tag', tag, staging], {
            timeoutMs: options.timeoutMs ?? 30 * 60_000,
            onStdout: log,
            onStderr: log,
          });
        }
      }

      writeTagFileAtomic(workstationImageTagPath(baseDataDir), tag);
      return { tag, hash, built: !exists };
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  });
}

export interface WorkstationRunArgsOptions {
  container: string;
  network: string;
  kubeconfigPath: string;
  imageTag: string;
}

/**
 * Builds the `docker run` argument array for the non-root, read-only workstation container (AC8, C-D7).
 */
export function buildWorkstationRunArgs(options: WorkstationRunArgsOptions): string[] {
  assertOwnedName(options.container);
  assertKindNetwork(options.network);
  const realKubeconfig = validateKubeconfigPath(options.kubeconfigPath);

  return [
    'run',
    '-d',
    '--name',
    options.container,
    '--network',
    options.network,
    '--init',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--read-only',
    '--pids-limit=512',
    '--memory=1g',
    '--memory-swap=1g',
    '--cpus=2',
    // ponytail: host uid must be 1000 to read the 0600 kubeconfig; upgrade trigger: a host with another uid
    `--user=${WORKSTATION_USER}`,
    '-e',
    'HOME=/home/dojo',
    '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=64m',
    '--tmpfs=/home/dojo:rw,nosuid,nodev,exec,size=256m,uid=1000,gid=1000,mode=0750',
    '--mount',
    `type=bind,source=${realKubeconfig},destination=${WORKSTATION_KUBECONFIG_MOUNT},readonly`,
    '--label',
    'net-dojo.managed=true',
    '--pull',
    'never',
    options.imageTag,
  ];
}

export async function workstationState(
  container: string = DEFAULT_WORKSTATION_CONTAINER,
): Promise<ContainerState> {
  assertOwnedName(container);
  return containerState(container);
}

export interface EnsureWorkstationOptions {
  container?: string;
  network?: string;
  kubeconfigPath?: string;
  imageTag?: string;
  baseDataDir?: string;
}

async function workstationMatchesConfig(
  container: string,
  expected: { imageTag: string; network: string; realKubeconfig: string },
): Promise<boolean> {
  try {
    const res = await executeDocker(
      [
        'container',
        'inspect',
        '--format',
        '{{.Name}}\t{{.State.Running}}\t{{.Config.Image}}\t{{.HostConfig.NetworkMode}}\t{{range .Mounts}}{{.Type}}:{{.Source}}:{{.Destination}}:{{.RW}};{{end}}',
        container,
      ],
      { timeoutMs: 15_000 },
    );
    const [gotName, running, gotImage, gotNetwork, gotMounts] = res.stdout.trimEnd().split('\t');
    const wantMount = `bind:${expected.realKubeconfig}:${WORKSTATION_KUBECONFIG_MOUNT}:false;`;
    return (
      gotName === `/${container}` &&
      running === 'true' &&
      gotImage === expected.imageTag &&
      gotNetwork === expected.network &&
      gotMounts === wantMount
    );
  } catch {
    return false;
  }
}

/**
 * Ensures the workstation container is running on the specified network with kubeconfig mounted read-only.
 * Returns true if the container was created or recreated, false on a no-op.
 */
export async function ensureWorkstation(options: EnsureWorkstationOptions = {}): Promise<boolean> {
  const container = options.container ?? DEFAULT_WORKSTATION_CONTAINER;
  const network = options.network ?? DEFAULT_WORKSTATION_NETWORK;
  const kubeconfigPath =
    options.kubeconfigPath ?? path.join(options.baseDataDir ?? dataDir(), 'kubeconfig');

  assertOwnedName(container);
  assertKindNetwork(network);

  const realKubeconfig = validateKubeconfigPath(kubeconfigPath);
  const imageTag = options.imageTag ?? readWorkstationImageTag(options.baseDataDir);

  const state = await workstationState(container);
  if (state === 'running') {
    if (await workstationMatchesConfig(container, { imageTag, network, realKubeconfig })) {
      return false;
    }
    await removeContainer(container);
  } else if (state === 'stopped') {
    await removeContainer(container);
  }

  const runArgs = buildWorkstationRunArgs({
    container,
    network,
    kubeconfigPath,
    imageTag,
  });

  await executeDocker(runArgs, { timeoutMs: 60_000 });
  return true;
}

export async function deleteWorkstation(
  container: string = DEFAULT_WORKSTATION_CONTAINER,
): Promise<void> {
  assertOwnedName(container);
  await removeContainer(container);
}
