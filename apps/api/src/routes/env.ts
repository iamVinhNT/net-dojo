import { z } from 'zod';
import {
  CreateEnvResponse,
  DeleteEnvResponse,
  ERROR_CODES,
  EnvName,
  EnvStatusResponse,
  KindNodeName,
  KindNodeView,
  KindNodesResponse,
  NODE_VIEW_MAX_BYTES,
  NodeViewResponse,
  type EnvState,
} from '@net-dojo/shared';
import { executeDocker, ProcessError } from '../docker/index.js';
import { deleteDind, dindState } from '../env/dind.js';
import { installEnvoyGateway } from '../env/gateway.js';
import {
  DEFAULT_KIND_CLUSTER,
  DEFAULT_KIND_NETWORK,
  K8S_JOB_CREATE,
  K8S_JOB_DELETE,
  KIND_VERSION,
  clusterState,
  defaultKubeconfigPath,
  ensureKindNetwork,
  getDefaultDockerHost,
  makeCreateClusterRunner,
  makeDeleteClusterRunner,
} from '../env/k8s.js';
import { deleteSandbox, sandboxState } from '../env/sandbox.js';
import {
  DEFAULT_WORKSTATION_CONTAINER,
  buildWorkstationImage,
  deleteWorkstation,
  ensureEnvoyGatewayManifest,
  ensureWorkstation,
  workstationState,
} from '../env/workstation.js';
import { findRunningJobForEnv, listJobs, startEnvJob } from '../jobs/index.js';
import { LabRuntimeError, getLabRuntime, withSandboxLock } from '../labs/runtime/index.js';
import { createApiError } from '../server/errors.js';
import {
  clearReservedPortsForEnv,
  closeDindSessions,
  closeK8sSessions,
  closeSandboxSessions,
} from '../terminal/index.js';
import { run } from '../tools/exec.js';
import { toolBinaryAbsent, toolPath } from '../tools/index.js';
import type { RouteDefinition } from './registry.js';
import { examGateOpen } from './exam.js';

export const KIND_NODE_VIEW_ARGV: Record<KindNodeView, readonly string[]> = {
  'nft-ruleset': ['/usr/sbin/nft', 'list', 'ruleset'],
  'iptables-save': ['/usr/sbin/iptables-save'],
  'ip-route': ['/usr/sbin/ip', '-j', 'route'],
  conntrack: ['/usr/sbin/conntrack', '-L'],
};

let listKindNodesOverride: (() => Promise<KindNodeName[]>) | null = null;

export function _setListKindNodesForTesting(fn: (() => Promise<KindNodeName[]>) | null): void {
  listKindNodesOverride = fn;
}

export interface CreateK8sDeps {
  ensureEnvoyGatewayManifest: typeof ensureEnvoyGatewayManifest;
  buildWorkstationImage: typeof buildWorkstationImage;
  ensureWorkstation: typeof ensureWorkstation;
  installEnvoyGateway: typeof installEnvoyGateway;
}

const defaultCreateK8sDeps: CreateK8sDeps = {
  ensureEnvoyGatewayManifest,
  buildWorkstationImage,
  ensureWorkstation,
  installEnvoyGateway,
};

let createK8sDepsOverride: Partial<CreateK8sDeps> | null = null;

export function _setCreateK8sDepsForTesting(deps: Partial<CreateK8sDeps> | null): void {
  createK8sDepsOverride = deps;
}

async function defaultListKindNodes(): Promise<KindNodeName[]> {
  if (toolBinaryAbsent('kind', KIND_VERSION)) {
    return [];
  }
  const clusterName = getLabRuntime().getK8sConfig().clusterName || DEFAULT_KIND_CLUSTER;
  const kindBin = toolPath('kind', KIND_VERSION);
  const dockerHost = await getDefaultDockerHost();
  const res = await run(kindBin, ['get', 'nodes', '--name', clusterName], {
    env: { DOCKER_HOST: dockerHost },
    timeoutMs: 30_000,
  });
  return res.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${clusterName}-`))
    .flatMap((line) => {
      const parsed = KindNodeName.safeParse(line);
      return parsed.success ? [parsed.data] : [];
    });
}

async function listKindNodes(): Promise<KindNodeName[]> {
  return listKindNodesOverride ? listKindNodesOverride() : defaultListKindNodes();
}

async function safeEnvState(fn: () => Promise<EnvState>): Promise<EnvState> {
  try {
    return await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      state: 'error',
      imageTag: null,
      startedAt: null,
      error: message.slice(0, 2000) || 'Environment check failed',
    };
  }
}

function latestK8sJob() {
  const k8sJobs = listJobs().filter((j) => j.env === 'k8s');
  return k8sJobs[k8sJobs.length - 1];
}

async function k8sEnvState(): Promise<EnvState> {
  const running = findRunningJobForEnv('k8s');
  if (running && running.kind === K8S_JOB_CREATE) {
    return {
      state: 'creating',
      imageTag: null,
      startedAt: null,
      jobId: running.id,
    };
  }

  const latest = latestK8sJob();
  if (!running && latest && latest.kind === K8S_JOB_CREATE && latest.state === 'failed') {
    return {
      state: 'error',
      imageTag: null,
      startedAt: null,
      jobId: latest.id,
      error: (latest.error ?? 'Cluster creation failed').slice(0, 2000),
    };
  }

  const cluster = await clusterState();
  if (running) {
    return { ...cluster, jobId: running.id };
  }

  if (cluster.state === 'running') {
    const ws = await workstationState(DEFAULT_WORKSTATION_CONTAINER);
    if (ws === 'running') {
      return cluster;
    }
    return {
      state: 'error',
      imageTag: cluster.imageTag,
      startedAt: cluster.startedAt,
      error: 'Workstation container is not running. Delete and recreate the k8s environment.',
    };
  }

  return cluster;
}

export const getEnvRoute: RouteDefinition<unknown, unknown, unknown, EnvStatusResponse> = {
  method: 'GET',
  path: '/api/env',
  mutating: false,
  schemas: {
    response: EnvStatusResponse,
  },
  handler: async () => {
    const [sandbox, dind, k8s] = await Promise.all([
      safeEnvState(() => sandboxState()),
      safeEnvState(() => dindState()),
      safeEnvState(() => k8sEnvState()),
    ]);
    return {
      sandbox,
      dind,
      k8s,
    };
  },
};

export const postK8sEnvRoute: RouteDefinition<unknown, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/env/k8s',
  mutating: true,
  schemas: {
    response: CreateEnvResponse,
  },
  handler: async (_req, reply) => {
    if (!examGateOpen(reply)) return reply;

    const running = findRunningJobForEnv('k8s');
    if (running) {
      return reply.code(409).send({
        error: {
          code: ERROR_CODES.JOB_RUNNING,
          message: 'A k8s environment job is already running',
          jobId: running.id,
        },
      });
    }

    const cluster = await clusterState();
    if (cluster.state !== 'absent') {
      const message =
        cluster.state === 'running'
          ? 'Cluster already exists. Delete it first to recreate it.'
          : 'Cluster is in an error state. Delete it, then create it again.';
      return reply.code(409).send(createApiError(ERROR_CODES.BAD_REQUEST, message));
    }

    const createClusterRunner = makeCreateClusterRunner();
    const deps = { ...defaultCreateK8sDeps, ...createK8sDepsOverride };
    const { job, alreadyRunning } = startEnvJob(
      'k8s',
      K8S_JOB_CREATE,
      'Create Kubernetes cluster',
      async (ctx) => {
        ctx.emitStatus('Verifying Envoy Gateway manifest');
        await deps.ensureEnvoyGatewayManifest({ onLog: (msg) => ctx.emitLine(msg) });
        ctx.emitStatus('Ensuring kind network');
        await ensureKindNetwork();
        await createClusterRunner(ctx);
        ctx.emitStatus('Building workstation image');
        await deps.buildWorkstationImage({ onLog: (msg) => ctx.emitLine(msg) });
        ctx.emitStatus('Starting workstation');
        const wsRecreated = await deps.ensureWorkstation({
          container: DEFAULT_WORKSTATION_CONTAINER,
          network: DEFAULT_KIND_NETWORK,
          kubeconfigPath: defaultKubeconfigPath(),
        });
        if (wsRecreated) {
          clearReservedPortsForEnv('k8s');
        }
        ctx.emitStatus('Installing Envoy Gateway');
        await deps.installEnvoyGateway({
          container: DEFAULT_WORKSTATION_CONTAINER,
          signal: ctx.signal,
          onLog: (msg) => ctx.emitLine(msg),
        });
      },
    );

    if (alreadyRunning) {
      return reply.code(409).send({
        error: {
          code: ERROR_CODES.JOB_RUNNING,
          message: 'A k8s environment job is already running',
          jobId: job.id,
        },
      });
    }

    return reply.code(202).send({ jobId: job.id });
  },
};

const EnvParams = z.strictObject({
  env: EnvName,
});
type EnvParams = z.infer<typeof EnvParams>;

async function deleteSandboxEnv(): Promise<void> {
  await withSandboxLock(async () => {
    try {
      await closeSandboxSessions();
      await deleteSandbox();
      clearReservedPortsForEnv('sandbox');
    } finally {
      getLabRuntime().onSandboxDeleted();
    }
  });
}

async function deleteDindEnv(): Promise<void> {
  await withSandboxLock(async () => {
    try {
      await closeDindSessions();
      await deleteDind();
      clearReservedPortsForEnv('dind');
    } finally {
      getLabRuntime().onDindDeleted();
    }
  });
}

class K8sJobRunningError extends Error {
  readonly jobId: string;
  constructor(jobId: string) {
    super('A k8s environment job is already running');
    this.jobId = jobId;
  }
}

async function deleteK8sEnv(): Promise<void> {
  const deleteClusterRunner = makeDeleteClusterRunner();
  await withSandboxLock(async () => {
    const { job, alreadyRunning } = startEnvJob(
      'k8s',
      K8S_JOB_DELETE,
      'Delete Kubernetes cluster',
      async (ctx) => {
        await closeK8sSessions();
        ctx.emitStatus('Deleting workstation');
        await deleteWorkstation(DEFAULT_WORKSTATION_CONTAINER);
        await deleteClusterRunner(ctx);
        clearReservedPortsForEnv('k8s');
      },
    );
    if (alreadyRunning) {
      throw new K8sJobRunningError(job.id);
    }
    try {
      await job.promise;
      if (job.state === 'failed') {
        throw new Error(job.error ?? 'Failed to delete Kubernetes cluster');
      }
    } finally {
      getLabRuntime().onK8sDeleted();
    }
  });
}

export const deleteEnvRoute: RouteDefinition<EnvParams, unknown, unknown, unknown> = {
  method: 'DELETE',
  path: '/api/env/:env',
  mutating: true,
  schemas: {
    params: EnvParams,
    response: DeleteEnvResponse,
  },
  handler: async (req, reply) => {
    const { env } = req.params;
    if (!examGateOpen(reply)) return reply;

    if (env === 'k8s') {
      const running = findRunningJobForEnv('k8s');
      if (running) {
        return reply.code(409).send({
          error: {
            code: ERROR_CODES.JOB_RUNNING,
            message: 'A k8s environment job is already running',
            jobId: running.id,
          },
        });
      }
    }

    try {
      if (env === 'sandbox') {
        await deleteSandboxEnv();
      } else if (env === 'dind') {
        await deleteDindEnv();
      } else {
        await deleteK8sEnv();
      }
    } catch (err) {
      if (err instanceof K8sJobRunningError) {
        return reply.code(409).send({
          error: {
            code: ERROR_CODES.JOB_RUNNING,
            message: err.message,
            jobId: err.jobId,
          },
        });
      }
      if (err instanceof LabRuntimeError) {
        return reply.code(err.statusCode).send(createApiError(err.code, err.message));
      }
      throw err;
    }
    return { ok: true as const, env };
  },
};

export const getKindNodesRoute: RouteDefinition<unknown, unknown, unknown, KindNodesResponse> = {
  method: 'GET',
  path: '/api/env/k8s/nodes',
  mutating: false,
  schemas: {
    response: KindNodesResponse,
  },
  handler: async () => {
    const nodes = await listKindNodes();
    return { nodes };
  },
};

const KindNodeViewParams = z.strictObject({
  node: KindNodeName,
  view: KindNodeView,
});
type KindNodeViewParams = z.infer<typeof KindNodeViewParams>;

export const getKindNodeViewRoute: RouteDefinition<KindNodeViewParams, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/env/k8s/nodes/:node/views/:view',
  mutating: false,
  schemas: {
    params: KindNodeViewParams,
    response: NodeViewResponse,
  },
  handler: async (req, reply) => {
    const { node, view } = req.params;
    const nodes = await listKindNodes();
    if (!nodes.includes(node)) {
      return reply
        .code(404)
        .send(createApiError(ERROR_CODES.NOT_FOUND, `Kind node "${node}" not found`));
    }

    const argv = KIND_NODE_VIEW_ARGV[view];
    const maxBuffer = NODE_VIEW_MAX_BYTES + 128 * 1024;
    let rawStdout: string;
    try {
      const res = await executeDocker(['exec', node, ...argv], {
        timeoutMs: 15_000,
        maxBuffer,
      });
      rawStdout = res.stdout;
    } catch (err) {
      if (err instanceof ProcessError && err.stderr.startsWith('maxBuffer exceeded')) {
        rawStdout = err.stdout;
      } else {
        throw err;
      }
    }
    const rawBuf = Buffer.from(rawStdout, 'utf8');
    const truncated = rawBuf.byteLength > NODE_VIEW_MAX_BYTES;
    const output =
      rawBuf.byteLength > NODE_VIEW_MAX_BYTES
        ? rawBuf.subarray(0, NODE_VIEW_MAX_BYTES).toString('utf8')
        : rawStdout;

    return {
      node,
      view,
      output,
      truncated,
    };
  },
};
