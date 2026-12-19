import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { resetDockerRunner, setDockerRunner } from '../src/docker/index.js';
import type { RunResult } from '../src/tools/exec.js';
import { resetExamEngine, setExamEngine, type ExamEngine, type ExamOwner } from '../src/exam/index.js';
import { readImagesLock } from '../src/env/dind.js';
import { clearLabCache, reloadLabs } from '../src/labs/loader/index.js';
import { clearSandboxLock, resetLabRuntime } from '../src/labs/runtime/index.js';
import { buildServer } from '../src/server/index.js';
import { _resetSessionManagerForTesting } from '../src/terminal/session-manager.js';
import { injectLocal } from './helpers/inject.js';

const DIND_FIXTURES_DIR = path.join(findRepoRoot(), 'tests/fixtures/labs');

function fakeEngine(gateClosed: boolean, owner: ExamOwner | null = null): ExamEngine {
  return { gateClosed: () => gateClosed, owner: () => owner } as unknown as ExamEngine;
}

describe('/api/env dind routes and exam gate (T11)', () => {
  let prevDataDir: string | undefined;
  let dataDir: string;

  beforeEach(() => {
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-env-dind-routes-'));
    process.env.NET_DOJO_DATA_DIR = dataDir;
    clearSandboxLock();
    resetLabRuntime();
    resetExamEngine();
    _resetSessionManagerForTesting();
    reloadLabs(DIND_FIXTURES_DIR);
  });

  afterEach(() => {
    resetDockerRunner();
    resetExamEngine();
    resetLabRuntime();
    clearSandboxLock();
    clearLabCache();
    _resetSessionManagerForTesting();
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('GET /api/env includes the dind state', async () => {
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'container' && args[1] === 'inspect' && args[4] === 'net-dojo-dind') {
        return {
          exitCode: 0,
          stdout: '/net-dojo-dind\ttrue\tdocker.io/library/docker:29-dind@sha256:ff6bd2b6\t2026-12-17T10:00:00Z\n',
          stderr: '',
        };
      }
      if (args[0] === 'exec' && args[1] === 'net-dojo-dind' && args[2] === 'test') {
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'exec' && args[1] === 'net-dojo-dind' && args[2] === 'docker' && args[3] === 'image') {
        const ref = args[args.length - 1];
        const entry = Object.values(readImagesLock()).find((img) => img.ref === ref);
        return { exitCode: 0, stdout: `${entry?.digest ?? 'sha256:1234'}\n`, stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, { method: 'GET', url: '/api/env' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        sandbox: { state: 'absent', imageTag: null, startedAt: null },
        dind: {
          state: 'running',
          imageTag: 'docker.io/library/docker:29-dind@sha256:ff6bd2b6',
          startedAt: '2026-12-17T10:00:00Z',
        },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      });
    } finally {
      await server.close();
    }
  });

  it('DELETE /api/env/dind without exam calls deleteDind with default names (container, network, volume)', async () => {
    const calls: string[][] = [];
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      calls.push(args);
      if (args[0] === 'container' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: '/net-dojo-dind true\n', stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'net-dojo-dind-net\n', stderr: '' };
      }
      if (args[0] === 'volume' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'net-dojo-dind-cache\n', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, { method: 'DELETE', url: '/api/env/dind' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, env: 'dind' });
      expect(calls).toContainEqual(['container', 'rm', '--force', 'net-dojo-dind']);
      expect(calls).toContainEqual(['network', 'rm', 'net-dojo-dind-net']);
      expect(calls).toContainEqual(['volume', 'rm', 'net-dojo-dind-cache']);
    } finally {
      await server.close();
    }
  });

  it('GET /api/env catches per-env Docker errors and reports state error without losing sandbox status', async () => {
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'container' && args[1] === 'inspect' && args[4] === 'net-dojo-sandbox') {
        return {
          exitCode: 0,
          stdout: '/net-dojo-sandbox\ttrue\tnet-dojo-sandbox:abc\t2026-12-17T10:00:00Z\n',
          stderr: '',
        };
      }
      if (args[0] === 'container' && args[1] === 'inspect' && args[4] === 'net-dojo-dind') {
        throw new Error('dind inspect boom');
      }
      return { exitCode: 1, stdout: '', stderr: 'No such container' };
    });

    const server = buildServer({ logger: false });
    try {
      const res = await injectLocal(server, { method: 'GET', url: '/api/env' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        sandbox: {
          state: 'running',
          imageTag: 'net-dojo-sandbox:abc',
          startedAt: '2026-12-17T10:00:00Z',
        },
        dind: {
          state: 'error',
          imageTag: null,
          startedAt: null,
          error: 'dind inspect boom',
        },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      });
    } finally {
      await server.close();
    }
  });

  it('returns 409 EXAM_IN_PROGRESS for DELETE /api/env/dind and Start of a dind lab while an exam is active', async () => {
    setDockerRunner(async () => {
      throw new Error('Docker must not be called when exam gate is closed');
    });
    setExamEngine(fakeEngine(true));
    const server = buildServer({ logger: false });
    try {
      const delRes = await injectLocal(server, { method: 'DELETE', url: '/api/env/dind' });
      expect(delRes.statusCode).toBe(409);
      expect(delRes.json().error.code).toBe(ERROR_CODES.EXAM_IN_PROGRESS);

      const startRes = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-dind/start' });
      expect(startRes.statusCode).toBe(409);
      expect(startRes.json().error.code).toBe(ERROR_CODES.EXAM_IN_PROGRESS);
    } finally {
      await server.close();
    }
  });
});
