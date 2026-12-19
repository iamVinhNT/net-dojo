import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES, NODE_VIEW_MAX_BYTES, type KindNodeView } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { ProcessError, resetDockerRunner, setDockerRunner } from '../src/docker/index.js';
import { loadImagesLock, resetKindRunner, setKindRunner } from '../src/env/k8s.js';
import { resetExamEngine, setExamEngine, type ExamEngine, type ExamOwner } from '../src/exam/index.js';
import { listJobs, resetJobManager, shutdownJobs, startJob } from '../src/jobs/index.js';
import { clearLabCache, reloadLabs } from '../src/labs/loader/index.js';
import { clearSandboxLock, resetLabRuntime } from '../src/labs/runtime/index.js';
import { _resetJobSseStreamsForTesting } from '../src/routes/jobs.js';
import {
  _setCreateK8sDepsForTesting,
  _setListKindNodesForTesting,
  KIND_NODE_VIEW_ARGV,
} from '../src/routes/env.js';
import { listRoutes } from '../src/routes/index.js';
import { buildServer } from '../src/server/index.js';
import { _resetSessionManagerForTesting } from '../src/terminal/session-manager.js';
import type { RunResult, StreamHandle } from '../src/tools/exec.js';
import { injectLocal } from './helpers/inject.js';

const FIXTURES_DIR = path.join(findRepoRoot(), 'tests/fixtures/labs');

function fakeEngine(gateClosed: boolean, owner: ExamOwner | null = null): ExamEngine {
  return { gateClosed: () => gateClosed, owner: () => owner } as unknown as ExamEngine;
}

function makeStreamHandle(promise: Promise<number>): StreamHandle {
  return Object.assign(promise, {
    child: null as unknown as ChildProcess,
    promise,
  });
}

describe('/api/env/k8s, /api/jobs, node views, and exam gate (T12)', () => {
  let prevDataDir: string | undefined;
  let dataDir: string;

  beforeEach(() => {
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-env-k8s-routes-'));
    process.env.NET_DOJO_DATA_DIR = dataDir;
    clearSandboxLock();
    resetLabRuntime();
    resetExamEngine();
    resetJobManager();
    _resetJobSseStreamsForTesting();
    _setListKindNodesForTesting(null);
    _setCreateK8sDepsForTesting(null);
    _resetSessionManagerForTesting();
    reloadLabs(FIXTURES_DIR);
  });

  afterEach(async () => {
    await shutdownJobs(100);
    resetJobManager();
    _resetJobSseStreamsForTesting();
    _setListKindNodesForTesting(null);
    _setCreateK8sDepsForTesting(null);
    resetDockerRunner();
    resetKindRunner();
    resetExamEngine();
    resetLabRuntime();
    clearSandboxLock();
    clearLabCache();
    _resetSessionManagerForTesting();
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('POST /api/env/k8s twice while job runs returns 409 JOB_RUNNING with error.jobId', async () => {
    let releaseCluster!: () => void;
    const clusterGate = new Promise<number>((resolve) => {
      releaseCluster = () => resolve(0);
    });

    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'net-dojo-kind\n', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      installTool: async (opts) => ({
        tool: opts.tool,
        version: opts.version,
        path: '/fake/kind',
        downloaded: false,
        sha256: '0'.repeat(64),
      }),
      run: async (_bin, args) => {
        if (args[0] === 'get' && args[1] === 'clusters') {
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      runStream: () => makeStreamHandle(clusterGate),
    });

    _setCreateK8sDepsForTesting({
      ensureEnvoyGatewayManifest: async () => path.join(dataDir, 'manifests', 'envoy-gateway-install.yaml'),
    });

    const server = buildServer({ logger: false });
    try {
      const first = await injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      expect(first.statusCode).toBe(202);
      const { jobId } = first.json() as { jobId: string };
      expect(jobId).toBeTruthy();

      const envRes = await injectLocal(server, { method: 'GET', url: '/api/env' });
      expect(envRes.statusCode).toBe(200);
      expect(envRes.json().k8s).toEqual({
        state: 'creating',
        imageTag: null,
        startedAt: null,
        jobId,
      });

      const second = await injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      expect(second.statusCode).toBe(409);
      expect(second.json()).toEqual({
        error: {
          code: ERROR_CODES.JOB_RUNNING,
          message: 'A k8s environment job is already running',
          jobId,
        },
      });
    } finally {
      releaseCluster();
      await server.close();
    }
  });

  it('POST /api/env/k8s when cluster already running or in error returns 409 without calling createCluster', async () => {
    let createCalled = false;
    let nodeRunning = 'true';

    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      if (args[0] === 'container' && args[1] === 'inspect' && args[4] === 'net-dojo-k8s-control-plane') {
        return {
          exitCode: 0,
          stdout: `${nodeRunning}\t2026-12-17T10:00:00Z\tkindest/node:v1.37.0\n`,
          stderr: '',
        };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      run: async (_bin, args) => {
        if (args[0] === 'get' && args[1] === 'clusters') {
          return { exitCode: 0, stdout: 'net-dojo-k8s\n', stderr: '' };
        }
        if (args[0] === 'get' && args[1] === 'nodes') {
          return { exitCode: 0, stdout: 'net-dojo-k8s-control-plane\n', stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      runStream: () => {
        createCalled = true;
        return makeStreamHandle(Promise.resolve(0));
      },
    });

    const server = buildServer({ logger: false });
    try {
      const runningRes = await injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      expect(runningRes.statusCode).toBe(409);
      expect(runningRes.json()).toEqual({
        error: {
          code: ERROR_CODES.BAD_REQUEST,
          message: 'Cluster already exists. Delete it first to recreate it.',
        },
      });
      expect(createCalled).toBe(false);

      nodeRunning = 'false';
      const errorRes = await injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      expect(errorRes.statusCode).toBe(409);
      expect(errorRes.json()).toEqual({
        error: {
          code: ERROR_CODES.BAD_REQUEST,
          message: 'Cluster is in an error state. Delete it, then create it again.',
        },
      });
      expect(createCalled).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('DELETE /api/env/k8s deletes workstation before deleting the kind cluster and network', async () => {
    const order: string[] = [];

    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      if (args[0] === 'container' && args[1] === 'inspect' && args[4] === 'net-dojo-workstation') {
        return { exitCode: 0, stdout: '/net-dojo-workstation true\n', stderr: '' };
      }
      if (args[0] === 'container' && args[1] === 'rm' && args[3] === 'net-dojo-workstation') {
        order.push('workstation:rm');
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect' && args[4] === 'net-dojo-kind') {
        return { exitCode: 0, stdout: 'net-dojo-kind\n', stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'rm' && args[2] === 'net-dojo-kind') {
        order.push('network:rm');
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      run: async (_bin, args) => {
        if (args[0] === 'delete' && args[1] === 'cluster') {
          order.push('kind:delete');
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, { method: 'DELETE', url: '/api/env/k8s' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, env: 'k8s' });
      expect(order).toEqual(['workstation:rm', 'kind:delete', 'network:rm']);
    } finally {
      await server.close();
    }
  });

  it('GET /api/jobs/:id/events validates after, emits id lines, and caps concurrent streams', async () => {
    const server = buildServer({ logger: false });
    await server.listen({ host: '127.0.0.1', port: 0 });
    const addr = server.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    let finishLongJob!: () => void;
    const controllers: AbortController[] = [];

    try {
      const doneJob = startJob('k8s:create', 'Done job', async (ctx) => {
        ctx.emitStatus('Step 1');
        ctx.emitLine('Line 1');
      });
      await doneJob.promise;

      const badAfter1 = await fetch(`${baseUrl}/api/jobs/${doneJob.id}/events?after=-1`, {
        headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` },
      });
      expect(badAfter1.status).toBe(400);
      expect(((await badAfter1.json()) as { error: { code: string } }).error.code).toBe(
        ERROR_CODES.VALIDATION_FAILED,
      );

      const badAfter2 = await fetch(`${baseUrl}/api/jobs/${doneJob.id}/events?after=abc`, {
        headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` },
      });
      expect(badAfter2.status).toBe(400);
      expect(((await badAfter2.json()) as { error: { code: string } }).error.code).toBe(
        ERROR_CODES.VALIDATION_FAILED,
      );

      const sseRes = await fetch(`${baseUrl}/api/jobs/${doneJob.id}/events`, {
        headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` },
      });
      expect(sseRes.status).toBe(200);
      const sseBody = await sseRes.text();
      expect(sseBody).toContain('id: 0\ndata: ');
      expect(sseBody).toContain('id: 1\ndata: ');
      expect(sseBody).toContain('"kind":"done"');

      // Concurrent stream cap (8)
      const longJob = startJob('k8s:create', 'Long job', () => new Promise<void>((r) => {
        finishLongJob = r;
      }));

      for (let i = 0; i < 8; i++) {
        const ac = new AbortController();
        controllers.push(ac);
        const r = await fetch(`${baseUrl}/api/jobs/${longJob.id}/events`, {
          signal: ac.signal,
          headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` },
        });
        expect(r.status).toBe(200);
      }

      const ninth = await fetch(`${baseUrl}/api/jobs/${longJob.id}/events`, {
        headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` },
      });
      expect(ninth.status).toBe(429);
    } finally {
      for (const ac of controllers) ac.abort();
      finishLongJob?.();
      await server.close();
    }
  });

  it('GET /api/env/k8s/nodes/:node/views/:view validates node (400/404), registers mutating:false, uses fixed argv, and truncates at 256 KiB', async () => {
    const viewRoute = listRoutes().find((r) => r.path === '/api/env/k8s/nodes/:node/views/:view');
    expect(viewRoute).toEqual({
      method: 'GET',
      path: '/api/env/k8s/nodes/:node/views/:view',
      mutating: false,
    });

    _setListKindNodesForTesting(async () => ['net-dojo-k8s-control-plane']);

    const execCalls: string[][] = [];
    let largeOutput = false;
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      execCalls.push(args);
      if (largeOutput) {
        return { exitCode: 0, stdout: 'x'.repeat(NODE_VIEW_MAX_BYTES + 1024), stderr: '' };
      }
      return { exitCode: 0, stdout: `output for ${args.join(' ')}`, stderr: '' };
    });

    const server = buildServer({ logger: false });
    try {
      const badNode = await injectLocal(server, {
        method: 'GET',
        url: '/api/env/k8s/nodes/evil-node/views/nft-ruleset',
      });
      expect(badNode.statusCode).toBe(400);
      expect(badNode.json().error.code).toBe(ERROR_CODES.VALIDATION_FAILED);

      const missingNode = await injectLocal(server, {
        method: 'GET',
        url: '/api/env/k8s/nodes/net-dojo-k8s-worker99/views/nft-ruleset',
      });
      expect(missingNode.statusCode).toBe(404);
      expect(missingNode.json().error.code).toBe(ERROR_CODES.NOT_FOUND);

      for (const view of Object.keys(KIND_NODE_VIEW_ARGV) as KindNodeView[]) {
        const res = await injectLocal(server, {
          method: 'GET',
          url: `/api/env/k8s/nodes/net-dojo-k8s-control-plane/views/${view}`,
        });
        expect(res.statusCode).toBe(200);
        expect(res.json().truncated).toBe(false);
        expect(execCalls[execCalls.length - 1]).toEqual([
          'exec',
          'net-dojo-k8s-control-plane',
          ...KIND_NODE_VIEW_ARGV[view],
        ]);
      }

      largeOutput = true;
      const truncatedRes = await injectLocal(server, {
        method: 'GET',
        url: '/api/env/k8s/nodes/net-dojo-k8s-control-plane/views/nft-ruleset',
      });
      expect(truncatedRes.statusCode).toBe(200);
      expect(truncatedRes.json().truncated).toBe(true);
      expect(Buffer.byteLength(truncatedRes.json().output, 'utf8')).toBe(NODE_VIEW_MAX_BYTES);
    } finally {
      await server.close();
    }
  });

  it('exam gate returns 409 EXAM_IN_PROGRESS for POST /api/env/k8s, DELETE /api/env/k8s, and Start of a k8s lab before any side effect', async () => {
    let dockerCalled = false;
    setDockerRunner(async () => {
      dockerCalled = true;
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    setExamEngine(fakeEngine(true));

    const server = buildServer({ logger: false });
    try {
      const postRes = await injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      expect(postRes.statusCode).toBe(409);
      expect(postRes.json().error.code).toBe(ERROR_CODES.EXAM_IN_PROGRESS);

      const delRes = await injectLocal(server, { method: 'DELETE', url: '/api/env/k8s' });
      expect(delRes.statusCode).toBe(409);
      expect(delRes.json().error.code).toBe(ERROR_CODES.EXAM_IN_PROGRESS);

      const startRes = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-k8s/start' });
      expect(startRes.statusCode).toBe(409);
      expect(startRes.json().error.code).toBe(ERROR_CODES.EXAM_IN_PROGRESS);

      expect(dockerCalled).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('two concurrent POST /api/env/k8s yield exactly one 202, one 409 JOB_RUNNING, and one create runner call', async () => {
    let releaseClusterState!: () => void;
    const clusterStateGate = new Promise<void>((r) => {
      releaseClusterState = r;
    });
    let clusterStateChecks = 0;
    let createCalls = 0;
    let releaseJob!: () => void;
    const jobGate = new Promise<number>((r) => {
      releaseJob = () => r(0);
    });

    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'net-dojo-kind\n', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      installTool: async (opts) => ({
        tool: opts.tool,
        version: opts.version,
        path: '/fake/kind',
        downloaded: false,
        sha256: '0'.repeat(64),
      }),
      run: async (_bin, args) => {
        if (args[0] === 'get' && args[1] === 'clusters') {
          clusterStateChecks++;
          if (clusterStateChecks === 2) {
            releaseClusterState();
          }
          await clusterStateGate;
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      runStream: () => {
        createCalls++;
        return makeStreamHandle(jobGate);
      },
    });

    _setCreateK8sDepsForTesting({
      ensureEnvoyGatewayManifest: async () => path.join(dataDir, 'manifests', 'envoy-gateway-install.yaml'),
    });

    const server = buildServer({ logger: false });
    try {
      const [r1, r2] = await Promise.all([
        injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} }),
        injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} }),
      ]);
      const statuses = [r1.statusCode, r2.statusCode].sort();
      expect(statuses).toEqual([202, 409]);

      const winner = r1.statusCode === 202 ? r1 : r2;
      const loser = r1.statusCode === 409 ? r1 : r2;
      expect(loser.json()).toEqual({
        error: {
          code: ERROR_CODES.JOB_RUNNING,
          message: 'A k8s environment job is already running',
          jobId: winner.json().jobId,
        },
      });

      await new Promise((r) => setTimeout(r, 20));
      expect(createCalls).toBe(1);
    } finally {
      releaseJob();
      await server.close();
    }
  });

  it('concurrent POST /api/env/k8s and DELETE /api/env/k8s allow only one running job', async () => {
    let releaseClusterState!: () => void;
    const clusterStateGate = new Promise<void>((r) => {
      releaseClusterState = r;
    });
    let releaseDelete!: () => void;
    const deleteGate = new Promise<void>((r) => {
      releaseDelete = r;
    });
    let releaseJob!: () => void;
    const jobGate = new Promise<number>((r) => {
      releaseJob = () => r(0);
    });

    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'net-dojo-kind\n', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      installTool: async (opts) => ({
        tool: opts.tool,
        version: opts.version,
        path: '/fake/kind',
        downloaded: false,
        sha256: '0'.repeat(64),
      }),
      run: async (_bin, args) => {
        if (args[0] === 'get' && args[1] === 'clusters') {
          await clusterStateGate;
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        if (args[0] === 'delete' && args[1] === 'cluster') {
          await deleteGate;
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      runStream: () => makeStreamHandle(jobGate),
    });

    const server = buildServer({ logger: false });
    try {
      const postPromise = injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      await new Promise((r) => setTimeout(r, 10));
      const deletePromise = injectLocal(server, { method: 'DELETE', url: '/api/env/k8s' });
      await new Promise((r) => setTimeout(r, 10));
      releaseClusterState();

      const postRes = await postPromise;
      expect(postRes.statusCode).toBe(409);
      expect(postRes.json().error.code).toBe(ERROR_CODES.JOB_RUNNING);

      releaseDelete();
      const delRes = await deletePromise;
      expect(delRes.statusCode).toBe(200);
    } finally {
      releaseJob();
      await server.close();
    }
  });

  it('GET /api/env k8s does not report creating for k8s:delete and reports error with jobId when last k8s:create failed', async () => {
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });
    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      run: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
    });

    const server = buildServer({ logger: false });
    try {
      // Failed k8s:create job surfaces as state: 'error' with jobId and error text
      const failedCreate = startJob(
        'k8s:create',
        'Create cluster',
        async () => {
          throw new Error('workstation build failed');
        },
        { env: 'k8s' },
      );
      await failedCreate.promise.catch(() => {});

      const errEnv = await injectLocal(server, { method: 'GET', url: '/api/env' });
      expect(errEnv.statusCode).toBe(200);
      expect(errEnv.json().k8s).toEqual({
        state: 'error',
        imageTag: null,
        startedAt: null,
        jobId: failedCreate.id,
        error: 'workstation build failed',
      });

      // Running k8s:delete job must NOT report state: 'creating'
      let finishDelete!: () => void;
      const runningDelete = startJob(
        'k8s:delete',
        'Delete cluster',
        () => new Promise<void>((r) => {
          finishDelete = r;
        }),
        { env: 'k8s' },
      );
      const delEnv = await injectLocal(server, { method: 'GET', url: '/api/env' });
      expect(delEnv.statusCode).toBe(200);
      expect(delEnv.json().k8s.state).not.toBe('creating');
      expect(delEnv.json().k8s.jobId).toBe(runningDelete.id);
      finishDelete();
      await runningDelete.promise;
    } finally {
      await server.close();
    }
  });

  it('node view route handles maxBuffer overflow by returning truncated: true instead of 500', async () => {
    _setListKindNodesForTesting(async () => ['net-dojo-k8s-control-plane']);
    let capturedMaxBuffer: number | undefined;

    setDockerRunner(async (_cmd, _args, opts): Promise<RunResult> => {
      capturedMaxBuffer = opts?.maxBuffer;
      throw new ProcessError(
        'Command failed',
        1,
        'y'.repeat(NODE_VIEW_MAX_BYTES + 100),
        `maxBuffer exceeded (${opts?.maxBuffer} bytes)`,
      );
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, {
        method: 'GET',
        url: '/api/env/k8s/nodes/net-dojo-k8s-control-plane/views/nft-ruleset',
      });
      expect(capturedMaxBuffer).toBe(NODE_VIEW_MAX_BYTES + 128 * 1024);
      expect(res.statusCode).toBe(200);
      expect(res.json().truncated).toBe(true);
      expect(Buffer.byteLength(res.json().output, 'utf8')).toBe(NODE_VIEW_MAX_BYTES);
    } finally {
      await server.close();
    }
  });

  it('node view route reports truncated: false when stderr overflows maxBuffer but stdout was not cut', async () => {
    _setListKindNodesForTesting(async () => ['net-dojo-k8s-control-plane']);
    setDockerRunner(async (_cmd, _args, opts): Promise<RunResult> => {
      throw new ProcessError(
        'Command failed',
        1,
        'short stdout output\n',
        `maxBuffer exceeded (${opts?.maxBuffer} bytes)`,
      );
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, {
        method: 'GET',
        url: '/api/env/k8s/nodes/net-dojo-k8s-control-plane/views/nft-ruleset',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().truncated).toBe(false);
      expect(res.json().output).toBe('short stdout output\n');
    } finally {
      await server.close();
    }
  });

  it('POST /api/env/k8s runs steps in order: cluster -> workstation -> gateway', async () => {
    const order: string[] = [];
    const kindImages = Object.values(loadImagesLock()).filter((img) => img.use.includes('kind'));

    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'net-dojo-kind\n', stderr: '' };
      }
      if (args[0] === 'image' && args[1] === 'inspect') {
        const target = args[args.length - 1] ?? '';
        const match = kindImages.find((img) => img.ref === target);
        if (match) {
          return { exitCode: 0, stdout: JSON.stringify([`${match.ref}@${match.digest}`]), stderr: '' };
        }
      }
      if (args[0] === 'exec' && args[2] === 'crictl') {
        const lines = kindImages.map((img) => {
          const idx = img.ref.lastIndexOf(':');
          return `${img.ref.slice(0, idx)} ${img.ref.slice(idx + 1)} abc`;
        });
        return { exitCode: 0, stdout: `IMAGE TAG IMAGE ID\n${lines.join('\n')}\n`, stderr: '' };
      }
      if (args[0] === 'save' || args[0] === 'cp' || args[0] === 'exec') {
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    let clusterCreated = false;
    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      installTool: async (opts) => ({
        tool: opts.tool,
        version: opts.version,
        path: '/fake/kind',
        downloaded: false,
        sha256: '0'.repeat(64),
      }),
      run: async (_bin, args) => {
        if (args[0] === 'get' && args[1] === 'clusters') {
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        if (args[0] === 'get' && args[1] === 'kubeconfig') {
          return { exitCode: 0, stdout: 'apiVersion: v1\nkind: Config\nclusters: []\n', stderr: '' };
        }
        if (args[0] === 'get' && args[1] === 'nodes') {
          return { exitCode: 0, stdout: clusterCreated ? 'net-dojo-k8s-control-plane\n' : '', stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      runStream: () => {
        clusterCreated = true;
        order.push('cluster:create');
        return makeStreamHandle(Promise.resolve(0));
      },
    });

    _setCreateK8sDepsForTesting({
      ensureEnvoyGatewayManifest: async () => {
        order.push('manifest:verify');
        return path.join(dataDir, 'manifests', 'envoy-gateway-install.yaml');
      },
      buildWorkstationImage: async () => {
        order.push('workstation:build');
        return { tag: 'net-dojo-workstation:0123456789abcdef', hash: '0123456789abcdef', built: false };
      },
      ensureWorkstation: async () => {
        order.push('workstation:ensure');
        return true;
      },
      installEnvoyGateway: async (opts) => {
        order.push(`gateway:install:${opts?.container}`);
      },
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      expect(res.statusCode).toBe(202);
      const { jobId } = res.json() as { jobId: string };
      const job = listJobs().find((j) => j.id === jobId);
      expect(job).toBeDefined();
      await job!.promise;
      expect(job!.state, job!.error).toBe('succeeded');
      expect(order).toEqual([
        'manifest:verify',
        'cluster:create',
        'workstation:build',
        'workstation:ensure',
        'gateway:install:net-dojo-workstation',
      ]);
    } finally {
      await server.close();
    }
  });

  it('POST /api/env/k8s fails before creating the cluster when Envoy Gateway manifest checksum fails', async () => {
    let createCalled = false;
    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      run: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
      runStream: () => {
        createCalled = true;
        return makeStreamHandle(Promise.resolve(0));
      },
    });
    _setCreateK8sDepsForTesting({
      ensureEnvoyGatewayManifest: async () => {
        throw new Error('Checksum mismatch for envoy-gateway-install');
      },
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, { method: 'POST', url: '/api/env/k8s', payload: {} });
      expect(res.statusCode).toBe(202);
      const { jobId } = res.json() as { jobId: string };
      const job = listJobs().find((j) => j.id === jobId);
      expect(job).toBeDefined();
      await job!.promise.catch(() => {});
      expect(job!.state).toBe('failed');
      expect(job!.error).toContain('Checksum mismatch');
      expect(createCalled).toBe(false);
    } finally {
      await server.close();
    }
  });
});
