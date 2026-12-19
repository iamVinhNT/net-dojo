import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  ERROR_CODES,
  KIND_CLUSTER_NAME,
  KindNodeName,
  type EnvState,
} from '@net-dojo/shared';
import { dataDir, findRepoRoot } from '../config/paths.js';
import {
  assertLocalDockerHost,
  assertOwnedClusterName,
  executeDocker,
  ForeignNameError,
  isDockerNotFound,
  ProcessError,
  removeNetwork,
} from '../docker/index.js';
import type { JobContext, JobRunner } from '../jobs/index.js';
import { run, runStream } from '../tools/exec.js';
import {
  installTool,
  toolBinaryAbsent,
  toolPath,
  type RunOptions,
  type RunResult,
  type StreamHandle,
  type StreamOptions,
} from '../tools/index.js';

export const DEFAULT_KIND_CLUSTER = KIND_CLUSTER_NAME;
export const DEFAULT_KIND_NETWORK = 'net-dojo-kind';
export const KIND_VERSION = 'v0.33.0';
export const K8S_JOB_CREATE = 'k8s:create';
export const K8S_JOB_DELETE = 'k8s:delete';

// D7: kind joins only net-dojo-kind or a test network, never net-dojo-net or shared `kind`.
// Mirrors KIND_NETWORK_RE in apps/api/src/tools/exec.ts.
const KIND_NETWORK_RE = /^(net-dojo-kind|net-dojo-test-[a-z0-9][a-z0-9-]{0,40})$/;

function assertKindNetworkName(networkName: string): void {
  if (!KIND_NETWORK_RE.test(networkName)) {
    throw new ForeignNameError();
  }
}

export function defaultKubeconfigPath(): string {
  return path.join(dataDir(), 'kubeconfig');
}

export interface PinnedImage {
  name: string;
  ref: string;
  digest: string;
  use: string[];
}

const ImageEntrySchema = z.object({
  ref: z.string().min(1),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  use: z.array(z.string()),
});

const ImagesLockSchema = z.object({
  images: z.record(z.string(), ImageEntrySchema),
});

export function loadImagesLock(lockFilePath?: string): Record<string, PinnedImage> {
  const file = lockFilePath ?? path.join(findRepoRoot(), 'versions', 'images.lock.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const parsed = ImagesLockSchema.parse(raw);
  const result: Record<string, PinnedImage> = {};
  for (const [name, entry] of Object.entries(parsed.images)) {
    result[name] = { name, ...entry };
  }
  return result;
}

export class ImagePreloadError extends Error {
  readonly code = ERROR_CODES.IMAGE_PRELOAD_FAILED;
  readonly statusCode = 500;
  readonly image: string;

  constructor(image: string, detail: string, options?: ErrorOptions) {
    super(`Failed to preload image "${image}": ${detail}`, options);
    this.name = 'ImagePreloadError';
    this.image = image;
  }
}

export interface KindRunner {
  run: (toolPath: string, args: string[], options?: RunOptions) => Promise<RunResult>;
  runStream: (toolPath: string, args: string[], options?: StreamOptions) => StreamHandle;
  installTool: typeof installTool;
  toolPath: typeof toolPath;
  toolBinaryAbsent: typeof toolBinaryAbsent;
}

const defaultKindRunner: KindRunner = {
  run,
  runStream,
  installTool,
  toolPath,
  toolBinaryAbsent,
};

let activeKindRunner: KindRunner | null = null;

export function setKindRunner(runner: Partial<KindRunner> | null): void {
  if (runner === null) {
    activeKindRunner = null;
    return;
  }
  activeKindRunner = { ...defaultKindRunner, ...runner };
}

export function resetKindRunner(): void {
  activeKindRunner = null;
}

function getKindRunner(): KindRunner {
  return activeKindRunner ?? defaultKindRunner;
}

export interface K8sClusterOptions {
  clusterName?: string;
  networkName?: string;
  kubeconfigPath?: string;
  /** Override base data directory (defaults to dataDir()). */
  dataDir?: string;
  /** Override images to preload (e.g. only busybox in integration tests). */
  images?: PinnedImage[];
  /** Override kind node image ref@digest (defaults to kind-node in versions/images.lock.json). */
  nodeImage?: string;
}

function assertKubeconfigUnderDataDir(kubeconfigPath: string, baseDataDir: string): void {
  if (!kubeconfigPath || !path.isAbsolute(kubeconfigPath)) {
    throw new Error(`Invalid kubeconfig path "${kubeconfigPath}": must be a non-empty absolute path`);
  }
  const resolvedBase = path.resolve(baseDataDir);
  const resolvedTarget = path.resolve(kubeconfigPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Invalid kubeconfig path "${kubeconfigPath}": must resolve under dataDir "${resolvedBase}"`);
  }
}

function resolveOptions(opts: K8sClusterOptions = {}) {
  const clusterName = opts.clusterName ?? DEFAULT_KIND_CLUSTER;
  const networkName = opts.networkName ?? DEFAULT_KIND_NETWORK;
  const baseDataDir = opts.dataDir ?? dataDir();
  const kubeconfigPath = opts.kubeconfigPath ?? path.join(baseDataDir, 'kubeconfig');
  assertOwnedClusterName(clusterName);
  assertKindNetworkName(networkName);
  assertKubeconfigUnderDataDir(kubeconfigPath, baseDataDir);
  return { clusterName, networkName, kubeconfigPath, baseDataDir };
}

export async function getDefaultDockerHost(): Promise<string> {
  const res = await executeDocker(
    ['context', 'inspect', 'default', '--format', '{{.Endpoints.docker.Host}}'],
    { timeoutMs: 15_000 },
  );
  const host = res.stdout.trim();
  if (!host) {
    throw new Error('docker context inspect default returned an empty Host endpoint');
  }
  assertLocalDockerHost(host);
  return host;
}

/**
 * Ensures the kind Docker network exists as a plain bridge (not --internal: kind nodes need
 * routable networking; labs never pull images).
 */
export async function ensureKindNetwork(networkName: string = DEFAULT_KIND_NETWORK): Promise<void> {
  assertKindNetworkName(networkName);
  try {
    const res = await executeDocker(
      ['network', 'inspect', '--format', '{{.Name}}', networkName],
      { timeoutMs: 15_000 },
    );
    if (res.stdout.trim() === networkName) {
      return;
    }
  } catch (err) {
    if (!(err instanceof ProcessError && isDockerNotFound(err.stderr, 'network', networkName))) {
      throw err;
    }
  }
  await executeDocker(['network', 'create', '--driver', 'bridge', networkName], {
    timeoutMs: 30_000,
  });
}

export function buildKindConfigYaml(): string {
  return [
    'kind: Cluster',
    'apiVersion: kind.x-k8s.io/v1alpha4',
    'networking:',
    '  kubeProxyMode: nftables',
    'nodes:',
    '  - role: control-plane',
    '  - role: worker',
    '  - role: worker',
    '',
  ].join('\n');
}

// kind v0.33.0 `get nodes|clusters|kubeconfig` do not accept `--kubeconfig` (they inspect Docker
// labels / print to stdout). Every `create cluster` and `delete cluster` call carries `--kubeconfig <abs>`.
async function getKindNodes(
  kindBin: string,
  clusterName: string,
  dockerHost: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const res = await getKindRunner().run(
    kindBin,
    ['get', 'nodes', '--name', clusterName],
    {
      env: { DOCKER_HOST: dockerHost },
      signal,
      timeoutMs: 30_000,
    },
  );
  return res.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function hasPinnedDigest(repoDigests: string[] | null, digest: string): boolean {
  return !!repoDigests && repoDigests.some((d) => d === digest || d.endsWith(`@${digest}`));
}

async function ensureHostImage(
  image: PinnedImage,
  signal?: AbortSignal,
): Promise<{ saveTarget: string; needsTagInNode: boolean }> {
  const inspectDigests = async (target: string): Promise<string[] | null> => {
    try {
      const res = await executeDocker(
        ['image', 'inspect', '--format', '{{json .RepoDigests}}', target],
        { timeoutMs: 15_000, signal },
      );
      return JSON.parse(res.stdout.trim() || '[]') as string[];
    } catch (err) {
      if (err instanceof ProcessError && isDockerNotFound(err.stderr, 'image', target)) {
        return null;
      }
      throw err;
    }
  };

  const tagDigests = await inspectDigests(image.ref);
  if (hasPinnedDigest(tagDigests, image.digest)) {
    return { saveTarget: image.ref, needsTagInNode: false };
  }

  // Host tag is missing or points at another digest: pull by ref@digest and save by ref@digest
  // without mutating the user's host tag.
  const pinnedRef = `${image.ref}@${image.digest}`;
  await executeDocker(['pull', pinnedRef], { timeoutMs: 300_000, signal });
  const pinnedDigests = await inspectDigests(pinnedRef);
  if (!hasPinnedDigest(pinnedDigests, image.digest)) {
    throw new Error(`Pinned digest ${image.digest} not found in RepoDigests for ${pinnedRef}`);
  }
  return { saveTarget: pinnedRef, needsTagInNode: true };
}

function splitImageRepoTag(ref: string): { repo: string; tag?: string } {
  const lastSlash = ref.lastIndexOf('/');
  const lastColon = ref.lastIndexOf(':');
  if (lastColon > lastSlash) {
    return { repo: ref.slice(0, lastColon), tag: ref.slice(lastColon + 1) };
  }
  return { repo: ref };
}

function formatPreloadErrorDetail(err: unknown): string {
  if (err instanceof ProcessError) {
    const stderr = err.stderr.trim();
    if (stderr) {
      const truncated = stderr.length > 300 ? `${stderr.slice(0, 300)}...` : stderr;
      return `${err.message}: ${truncated}`;
    }
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

function hasCrictlImage(stdout: string, repo: string, tag: string | undefined): boolean {
  for (const line of stdout.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 2) continue;
    if (cols[0] === repo && (tag === undefined || cols[1] === tag)) {
      return true;
    }
  }
  return false;
}

/**
 * Imports all pinned images whose `use` contains `kind` into every node of the kind cluster
 * using `ctr -n k8s.io images import` (D5).
 */
export async function importImages(
  ctx: Pick<JobContext, 'emitStatus' | 'emitLine' | 'signal'> | undefined,
  opts: K8sClusterOptions = {},
): Promise<void> {
  const { clusterName, baseDataDir } = resolveOptions(opts);
  const runner = getKindRunner();
  const kindBin = runner.toolPath('kind', KIND_VERSION);
  const dockerHost = await getDefaultDockerHost();

  const images =
    opts.images ??
    Object.values(loadImagesLock()).filter((img) => img.use.includes('kind'));

  if (images.length === 0) {
    return;
  }

  const nodes = await getKindNodes(kindBin, clusterName, dockerHost, ctx?.signal);
  if (nodes.length === 0) {
    throw new ImagePreloadError(images[0]!.ref, `No nodes found for cluster "${clusterName}"`);
  }
  for (const node of nodes) {
    KindNodeName.parse(node);
  }

  fs.mkdirSync(baseDataDir, { recursive: true, mode: 0o700 });

  for (const image of images) {
    ctx?.emitStatus(`Preloading image ${image.ref}`);
    const tarPath = path.join(baseDataDir, `.tmp-kind-image-${crypto.randomBytes(6).toString('hex')}.tar`);
    try {
      const { saveTarget, needsTagInNode } = await ensureHostImage(image, ctx?.signal);
      // Save without --platform so the OCI index preserves the exact locked multi-arch digest
      // (needed when manifests/controllers reference image:tag@sha256:...).
      await executeDocker(['save', '-o', tarPath, saveTarget], {
        timeoutMs: 120_000,
        signal: ctx?.signal,
      });

      // /tmp in kindest/node is a systemd tmpfs not visible to `docker cp`; /var/tmp is on the rootfs.
      const nodeTarPath = `/var/tmp/net-dojo-preload-${crypto.randomBytes(4).toString('hex')}.tar`;
      for (const node of nodes) {
        ctx?.emitLine(`Importing ${image.ref} into ${node}`);
        try {
          await executeDocker(['cp', tarPath, `${node}:${nodeTarPath}`], {
            timeoutMs: 120_000,
            signal: ctx?.signal,
          });
          const importArgs = [
            'exec',
            node,
            'ctr',
            '-n',
            'k8s.io',
            'images',
            'import',
            ...(needsTagInNode ? ['--local', '--digests', '--index-name', image.ref] : []),
            nodeTarPath,
          ];
          const importRes = await executeDocker(importArgs, {
            timeoutMs: 120_000,
            signal: ctx?.signal,
          });
          if (needsTagInNode) {
            const match = /unpacking\s+(\S+)\s+\(/.exec(`${importRes.stdout}\n${importRes.stderr}`);
            if (match?.[1] && match[1] !== image.ref) {
              await executeDocker(
                ['exec', node, 'ctr', '-n', 'k8s.io', 'images', 'tag', '--force', match[1], image.ref],
                { timeoutMs: 30_000, signal: ctx?.signal },
              );
            }
            const { repo } = splitImageRepoTag(image.ref);
            await executeDocker(
              ['exec', node, 'ctr', '-n', 'k8s.io', 'images', 'tag', '--force', image.ref, `${repo}@${image.digest}`],
              { timeoutMs: 30_000, signal: ctx?.signal },
            );
          }
        } finally {
          await executeDocker(['exec', node, 'rm', '-f', nodeTarPath], {
            timeoutMs: 15_000,
          }).catch(() => {});
        }
      }

      const { repo, tag } = splitImageRepoTag(image.ref);
      for (const node of nodes) {
        const verifyRes = await executeDocker(['exec', node, 'crictl', 'images'], {
          timeoutMs: 30_000,
          signal: ctx?.signal,
        });
        if (!hasCrictlImage(verifyRes.stdout, repo, tag)) {
          throw new Error(`crictl images on ${node} does not list ${image.ref}`);
        }
      }
    } catch (err) {
      if (err instanceof ImagePreloadError) {
        throw err;
      }
      throw new ImagePreloadError(image.ref, formatPreloadErrorDetail(err), { cause: err });
    } finally {
      fs.rmSync(tarPath, { force: true });
    }
  }
}

/**
 * JobRunner (`k8s:create`) that installs kind, ensures the kind network, creates the 3-node
 * cluster, writes the internal kubeconfig (mode 0600), and preloads pinned images.
 */
export async function createCluster(
  ctx: JobContext,
  opts: K8sClusterOptions = {},
): Promise<void> {
  const { clusterName, networkName, kubeconfigPath, baseDataDir } = resolveOptions(opts);
  const runner = getKindRunner();

  ctx.emitStatus('Ensuring kind binary is installed');
  await runner.installTool({
    tool: 'kind',
    version: KIND_VERSION,
    onProgress: (msg) => ctx.emitLine(msg),
  });
  const kindBin = runner.toolPath('kind', KIND_VERSION);

  ctx.emitStatus(`Ensuring Docker network ${networkName}`);
  await ensureKindNetwork(networkName);
  const dockerHost = await getDefaultDockerHost();

  // Check after installing kind so a previously missing binary can never trick a caller
  // into overwriting or rolling back an already-existing cluster (F6).
  const existingClustersRes = await runner.run(kindBin, ['get', 'clusters'], {
    env: { DOCKER_HOST: dockerHost },
    signal: ctx.signal,
    timeoutMs: 30_000,
  });
  const alreadyExisted = existingClustersRes.stdout
    .split('\n')
    .map((line) => line.trim())
    .includes(clusterName);
  if (alreadyExisted) {
    throw new Error(`kind cluster "${clusterName}" already exists; refusing to overwrite or delete it`);
  }

  const nodesBefore = new Set(await getKindNodes(kindBin, clusterName, dockerHost, ctx.signal));
  if (nodesBefore.size > 0) {
    throw new Error(`kind cluster "${clusterName}" already has nodes; refusing to overwrite or delete it`);
  }

  const nodeImage = opts.nodeImage ?? (() => {
    const lock = loadImagesLock();
    const entry = lock['kind-node'];
    if (!entry) {
      throw new Error('kind-node entry missing in versions/images.lock.json');
    }
    return `${entry.ref}@${entry.digest}`;
  })();

  fs.mkdirSync(baseDataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(kubeconfigPath), { recursive: true, mode: 0o700 });

  const configPath = path.join(
    baseDataDir,
    `.tmp-kind-config-${clusterName}-${crypto.randomBytes(4).toString('hex')}.yaml`,
  );
  fs.writeFileSync(configPath, buildKindConfigYaml(), { mode: 0o600 });

  try {
    ctx.emitStatus(`Creating kind cluster ${clusterName}`);
    const ALREADY_EXISTS_RE = /node\(s\) already exist|cluster\s+\S+\s+already exists/i;
    let createSawAlreadyExists = false;
    const handleCreateOutput = (line: string) => {
      if (ALREADY_EXISTS_RE.test(line)) {
        createSawAlreadyExists = true;
      }
      ctx.emitLine(line);
    };
    const handle = runner.runStream(
      kindBin,
      [
        'create',
        'cluster',
        '--name',
        clusterName,
        '--config',
        configPath,
        '--image',
        nodeImage,
        '--kubeconfig',
        kubeconfigPath,
        '--wait',
        '180s',
      ],
      {
        env: {
          DOCKER_HOST: dockerHost,
          KIND_EXPERIMENTAL_DOCKER_NETWORK: networkName,
        },
        signal: ctx.signal,
        timeoutMs: 300_000,
        onStdout: handleCreateOutput,
        onStderr: handleCreateOutput,
      },
    );
    let createdNodes: string[] | null = null;
    let recordNodesFailed = false;
    let kubeconfigWrittenByThisJob = false;
    try {
      await handle.promise;
      // Record the exact nodes created by this job immediately after kind create succeeds.
      // Not tied to ctx.signal so an abort here still records and rolls back the cluster this job created.
      try {
        const nodesAfterCreate = await getKindNodes(kindBin, clusterName, dockerHost);
        createdNodes = nodesAfterCreate.filter((node) => !nodesBefore.has(node));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        ctx.emitLine(`Warning: could not record created kind nodes (${detail}); skipping rollback if a later step fails.`);
        recordNodesFailed = true;
      }

      ctx.emitStatus('Writing internal kubeconfig');
      const kubeconfigRes = await runner.run(
        kindBin,
        ['get', 'kubeconfig', '--internal', '--name', clusterName],
        {
          env: { DOCKER_HOST: dockerHost },
          signal: ctx.signal,
          timeoutMs: 30_000,
        },
      );
      fs.writeFileSync(kubeconfigPath, kubeconfigRes.stdout, { mode: 0o600 });
      kubeconfigWrittenByThisJob = true;
      fs.chmodSync(kubeconfigPath, 0o600);

      await importImages(ctx, { ...opts, dataDir: baseDataDir });
    } catch (err) {
      const errText =
        err instanceof ProcessError
          ? `${err.message}\n${err.stdout}\n${err.stderr}`
          : err instanceof Error
            ? err.message
            : String(err);
      const failedBecauseAlreadyExists = createSawAlreadyExists || ALREADY_EXISTS_RE.test(errText);
      // ponytail: kind get nodes tracks node names, not Docker container IDs; upgrade trigger: compare container IDs from `docker ps -aq --filter label=io.x-k8s.kind.cluster=<name>`.
      let shouldRollback = false;
      if (!failedBecauseAlreadyExists && !recordNodesFailed) {
        try {
          const currentNodes = await getKindNodes(kindBin, clusterName, dockerHost);
          if (currentNodes.length === 0) {
            ctx.emitLine(`No kind nodes were created for "${clusterName}"; nothing to delete.`);
            if (kubeconfigWrittenByThisJob) {
              fs.rmSync(kubeconfigPath, { force: true });
            }
          } else {
            const ownedSet = new Set(
              createdNodes ?? currentNodes.filter((node) => !nodesBefore.has(node)),
            );
            shouldRollback =
              ownedSet.size > 0 && currentNodes.every((node) => ownedSet.has(node));
            if (!shouldRollback) {
              ctx.emitLine(
                `Warning: skipping kind rollback for "${clusterName}" because current nodes do not all belong to this job.`,
              );
            }
          }
        } catch (nodesErr) {
          const detail = nodesErr instanceof Error ? nodesErr.message : String(nodesErr);
          ctx.emitLine(
            `Warning: could not verify kind nodes before rollback (${detail}); keeping cluster "${clusterName}" to avoid deleting unrelated nodes.`,
          );
          shouldRollback = false;
        }
      }
      // Roll back only when every current node is one this job created.
      // Not tied to ctx.signal so aborting during record or later steps still rolls back this job's cluster.
      if (shouldRollback) {
        try {
          await runner.run(
            kindBin,
            ['delete', 'cluster', '--name', clusterName, '--kubeconfig', kubeconfigPath],
            {
              env: { DOCKER_HOST: dockerHost },
              timeoutMs: 120_000,
            },
          );
        } catch (delErr) {
          const detail = delErr instanceof Error ? delErr.message : String(delErr);
          ctx.emitLine(`Warning: kind rollback delete failed for "${clusterName}" (${detail}).`);
        }
        fs.rmSync(kubeconfigPath, { force: true });
      }
      throw err;
    }
  } finally {
    fs.rmSync(configPath, { force: true });
  }
}

export function makeCreateClusterRunner(opts: K8sClusterOptions = {}): JobRunner {
  return (ctx) => createCluster(ctx, opts);
}

/**
 * Returns the state of the kind cluster (`absent`, `running`, or `error`) from `kind get clusters`
 * and its node containers.
 */
export async function clusterState(opts: K8sClusterOptions = {}): Promise<EnvState> {
  const { clusterName } = resolveOptions(opts);
  const runner = getKindRunner();

  if (runner.toolBinaryAbsent('kind', KIND_VERSION)) {
    return { state: 'absent', imageTag: null, startedAt: null };
  }

  const kindBin = runner.toolPath('kind', KIND_VERSION);
  const dockerHost = await getDefaultDockerHost();

  const clustersRes = await runner.run(kindBin, ['get', 'clusters'], {
    env: { DOCKER_HOST: dockerHost },
    timeoutMs: 30_000,
  });
  const clusters = clustersRes.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (!clusters.includes(clusterName)) {
    return { state: 'absent', imageTag: null, startedAt: null };
  }

  const nodes = await getKindNodes(kindBin, clusterName, dockerHost);
  if (nodes.length === 0) {
    return {
      state: 'error',
      imageTag: null,
      startedAt: null,
      error: `Cluster "${clusterName}" has no node containers`,
    };
  }

  let allRunning = true;
  let imageTag: string | null = null;
  let startedAt: string | null = null;
  const stoppedNodes: string[] = [];

  for (const node of nodes) {
    KindNodeName.parse(node);
    try {
      const inspectRes = await executeDocker(
        ['container', 'inspect', '--format', '{{.State.Running}}\t{{.State.StartedAt}}\t{{.Config.Image}}', node],
        { timeoutMs: 15_000 },
      );
      const [running, nodeStartedAt, nodeImage] = inspectRes.stdout.trim().split('\t');
      if (!imageTag && nodeImage) {
        imageTag = nodeImage;
      }
      if (running !== 'true') {
        allRunning = false;
        stoppedNodes.push(node);
      } else if (nodeStartedAt && (!startedAt || nodeStartedAt < startedAt)) {
        startedAt = nodeStartedAt;
      }
    } catch (err) {
      if (err instanceof ProcessError && isDockerNotFound(err.stderr, 'container', node)) {
        allRunning = false;
        stoppedNodes.push(node);
      } else {
        throw err;
      }
    }
  }

  if (!allRunning) {
    return {
      state: 'error',
      imageTag,
      startedAt: null,
      error: `Kind node(s) not running: ${stoppedNodes.join(', ')}`,
    };
  }

  return {
    state: 'running',
    imageTag,
    startedAt,
  };
}

/**
 * Deletes the kind cluster with `kind delete cluster --name <cluster> --kubeconfig <kubeconfig>`
 * and removes the kind network by exact name. Never touches `kind`, `kube-dojo-*`, or `~/.kube/config`.
 */
export async function deleteCluster(
  ctx?: Pick<JobContext, 'emitStatus' | 'emitLine' | 'signal'>,
  opts: K8sClusterOptions = {},
): Promise<void> {
  const { clusterName, networkName, kubeconfigPath } = resolveOptions(opts);
  const runner = getKindRunner();
  const dockerHost = await getDefaultDockerHost();

  if (!runner.toolBinaryAbsent('kind', KIND_VERSION)) {
    const kindBin = runner.toolPath('kind', KIND_VERSION);
    ctx?.emitStatus(`Deleting kind cluster ${clusterName}`);
    await runner.run(
      kindBin,
      ['delete', 'cluster', '--name', clusterName, '--kubeconfig', kubeconfigPath],
      {
        env: { DOCKER_HOST: dockerHost },
        signal: ctx?.signal,
        timeoutMs: 120_000,
      },
    );
  }

  fs.rmSync(kubeconfigPath, { force: true });

  ctx?.emitStatus(`Removing Docker network ${networkName}`);
  await removeNetwork(networkName);
}

export function makeDeleteClusterRunner(opts: K8sClusterOptions = {}): JobRunner {
  return (ctx) => deleteCluster(ctx, opts);
}
