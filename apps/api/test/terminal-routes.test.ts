import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MAX_TERMINAL_SESSIONS, TERMINAL_ERROR_CODES } from '@net-dojo/shared';
import { buildServer } from '../src/server/index.js';
import {
  LabRuntime,
  clearSandboxLock,
  resetLabRuntime,
  setLabRuntime,
} from '../src/labs/runtime/index.js';
import type { LoadedLab } from '../src/labs/loader/index.js';
import { ProgressStore } from '../src/progress/index.js';
import {
  _resetSessionManagerForTesting,
  _setDockerOpsForTesting,
  _setSessionOptionsForTesting,
} from '../src/terminal/session-manager.js';
import { injectLocal } from './helpers/inject.js';

function makeLab(): LoadedLab {
  return {
    id: 'fixture-gateway',
    title: 'Fixture Gateway',
    module: 1,
    competencies: ['net.1.routing'],
    kind: 'guided',
    level: 1,
    minutes: 10,
    env: 'sandbox',
    objectives: ['Test'],
    topology: {
      nodes: ['client', 'router', 'server'],
      links: [],
      addresses: {},
      routes: {},
    },
    setup: { steps: [] },
    checks: [{ id: 'c1', description: 'check', type: 'exec-output', node: 'client', argv: ['true'], weight: 1, timeoutMs: 5000, retryMs: 250, equals: '' }],
    hints: [],
    dir: '/tmp/fixture',
    lesson: '# Lesson',
    solution: { explanation: 'Done', steps: [] },
  };
}

describe('Terminal Routes (apps/api/src/routes/terminal.ts)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-routes-test-'));
    clearSandboxLock();
    resetLabRuntime();
    _resetSessionManagerForTesting();
  });

  afterEach(() => {
    clearSandboxLock();
    resetLabRuntime();
    _resetSessionManagerForTesting();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('POST /api/terminal/sessions rejects invalid node or env with 400 VALIDATION_FAILED', async () => {
    const server = buildServer();
    for (const body of [
      { env: 'sandbox', node: 'sw-lan' },
      { env: 'sandbox', node: 'UPPER' },
      { env: 'sandbox', node: '../etc' },
      { env: 'invalid', node: 'client' },
    ]) {
      const res = await injectLocal(server, {
        method: 'POST',
        url: '/api/terminal/sessions',
        body,
      });
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('POST /api/terminal/sessions rejects dind/k8s and inactive sandbox with 409 ENV_NOT_READY', async () => {
    const server = buildServer();
    for (const env of ['dind', 'k8s', 'sandbox']) {
      const res = await injectLocal(server, {
        method: 'POST',
        url: '/api/terminal/sessions',
        body: { env, node: 'client' },
      });
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body).error.code).toBe(TERMINAL_ERROR_CODES.ENV_NOT_READY);
    }
  });

  it('POST and DELETE reject foreign Origin with 403 FORBIDDEN_ORIGIN', async () => {
    const server = buildServer();
    const resPost = await server.inject({
      method: 'POST',
      url: '/api/terminal/sessions',
      headers: {
        host: '127.0.0.1:4100',
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      payload: { env: 'sandbox', node: 'client' },
    });
    expect(resPost.statusCode).toBe(403);
    expect(JSON.parse(resPost.body).error.code).toBe('FORBIDDEN_ORIGIN');

    const resDel = await server.inject({
      method: 'DELETE',
      url: '/api/terminal/sessions/0123456789ab',
      headers: {
        host: '127.0.0.1:4100',
        origin: 'https://evil.example',
      },
    });
    expect(resDel.statusCode).toBe(403);
    expect(JSON.parse(resDel.body).error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('AC14: GET /api/terminal/* rejects foreign Origin and cross-site Sec-Fetch-Site with 403', async () => {
    const server = buildServer();
    for (const url of [
      '/api/terminal/sessions',
      '/api/terminal/sessions/0123456789ab/ws?token=abcdef',
    ]) {
      const resOrigin = await server.inject({
        method: 'GET',
        url,
        headers: {
          host: '127.0.0.1:4100',
          origin: 'https://evil.example',
        },
      });
      expect(resOrigin.statusCode).toBe(403);
      expect(JSON.parse(resOrigin.body).error.code).toBe('FORBIDDEN_ORIGIN');

      const resCross = await server.inject({
        method: 'GET',
        url,
        headers: {
          host: '127.0.0.1:4100',
          'sec-fetch-site': 'cross-site',
        },
      });
      expect(resCross.statusCode).toBe(403);
      expect(JSON.parse(resCross.body).error.code).toBe('FORBIDDEN_CROSS_SITE');
    }
  });

  it('GET /api/terminal/sessions returns [] when empty', async () => {
    const server = buildServer();
    const res = await injectLocal(server, {
      method: 'GET',
      url: '/api/terminal/sessions',
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual([]);
  });

  it('DELETE /api/terminal/sessions/:id rejects bad id (400) and is idempotent for an unknown id (200, AC6)', async () => {
    const server = buildServer();
    const bad = await injectLocal(server, {
      method: 'DELETE',
      url: '/api/terminal/sessions/not-hex',
    });
    expect(bad.statusCode).toBe(400);
    expect(JSON.parse(bad.body).error.code).toBe('VALIDATION_FAILED');

    const missing = await injectLocal(server, {
      method: 'DELETE',
      url: '/api/terminal/sessions/0123456789ab',
    });
    // A session closed by Start, Reset or the exam is already gone: deleting it again is not an error.
    expect(missing.statusCode).toBe(200);
    expect(JSON.parse(missing.body)).toEqual({ ok: true });
  });

  it('GET /api/terminal/sessions/:id/ws returns 426 Upgrade Required for plain HTTP GET', async () => {
    const server = buildServer();
    const res = await injectLocal(server, {
      method: 'GET',
      url: '/api/terminal/sessions/0123456789ab/ws?token=abcdef',
    });
    expect(res.statusCode).toBe(426);
    expect(res.headers.upgrade).toBe('websocket');
    expect(JSON.parse(res.body).error.code).toBe('UPGRADE_REQUIRED');
  });

  it('creates up to 4 sessions, rejects unknown node (400) and 5th session (409), lists and deletes', async () => {
    const lab = makeLab();
    const runtime = new LabRuntime({
      getLabs: () => [lab],
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
    });
    setLabRuntime(runtime);
    await runtime.startLab(lab.id);

    const killCalls: Array<{ containerName: string; ip: string; port: number }> = [];
    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.18.0.5',
      execDetached: async () => {},
      killTtyd: async (containerName, ip, port) => {
        killCalls.push({ containerName, ip, port });
      },
    });
    _setSessionOptionsForTesting({
      waitForTtyd: async () => true,
    });

    const server = buildServer();

    const unknownNode = await injectLocal(server, {
      method: 'POST',
      url: '/api/terminal/sessions',
      body: { env: 'sandbox', node: 'missing-node' },
    });
    expect(unknownNode.statusCode).toBe(400);
    expect(JSON.parse(unknownNode.body).error.code).toBe('BAD_REQUEST');

    const ids: string[] = [];
    for (let i = 0; i < MAX_TERMINAL_SESSIONS; i++) {
      const res = await injectLocal(server, {
        method: 'POST',
        url: '/api/terminal/sessions',
        body: { env: 'sandbox', node: 'client' },
      });
      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.env).toBe('sandbox');
      expect(body.node).toBe('client');
      expect(body.token).toMatch(/^[0-9a-f]{64}$/);
      ids.push(body.id);
    }

    const fifth = await injectLocal(server, {
      method: 'POST',
      url: '/api/terminal/sessions',
      body: { env: 'sandbox', node: 'router' },
    });
    expect(fifth.statusCode).toBe(409);
    expect(JSON.parse(fifth.body).error.code).toBe(TERMINAL_ERROR_CODES.TERMINAL_BUSY);

    const listRes = await injectLocal(server, {
      method: 'GET',
      url: '/api/terminal/sessions',
    });
    expect(listRes.statusCode).toBe(200);
    const listed = JSON.parse(listRes.body) as Array<Record<string, unknown>>;
    expect(listed).toHaveLength(4);
    for (const entry of listed) {
      expect(entry).not.toHaveProperty('token');
    }

    const delRes = await injectLocal(server, {
      method: 'DELETE',
      url: `/api/terminal/sessions/${ids[0]}`,
    });
    expect(delRes.statusCode).toBe(200);
    expect(JSON.parse(delRes.body)).toEqual({ ok: true });
    expect(killCalls).toHaveLength(1);
    expect(killCalls[0]).toMatchObject({
      containerName: 'net-dojo-sandbox',
      ip: '172.18.0.5',
    });
    expect(killCalls[0]!.port).toBeGreaterThanOrEqual(7681);

    const listAfter = await injectLocal(server, {
      method: 'GET',
      url: '/api/terminal/sessions',
    });
    expect(JSON.parse(listAfter.body)).toHaveLength(3);
  });
});
