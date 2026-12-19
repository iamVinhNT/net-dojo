import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  LAB_ERROR_CODES,
  LabCheckResponse,
  LabDetailResponse,
  LabHintResponse,
  LabListResponse,
  LabResetResponse,
  LabSolutionResponse,
  LabStartResponse,
  ProgressResponse,
} from '@net-dojo/shared';
import { buildServer } from '../src/server/index.js';
import { clearLabCache, reloadLabs } from '../src/labs/loader/index.js';
import {
  LabRuntime,
  clearSandboxLock,
  resetLabRuntime,
  setLabRuntime,
} from '../src/labs/runtime/index.js';
import { PROGRESS_STATE_UNREADABLE, ProgressStore } from '../src/progress/index.js';
import { injectLocal } from './helpers/inject.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, 'fixtures/labs');

describe('labs routes (GET /api/labs, GET /api/labs/:id)', () => {
  let prevDataDir: string | undefined;
  let tempDataDir: string;

  beforeEach(() => {
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-routes-data-'));
    process.env.NET_DOJO_DATA_DIR = tempDataDir;
    reloadLabs(FIXTURES_DIR);
  });

  afterEach(() => {
    clearSandboxLock();
    resetLabRuntime();
    clearLabCache();
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it('GET /api/labs returns LabListResponse matching shared schema', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs');

    expect(res.statusCode).toBe(200);
    const parsed = LabListResponse.parse(JSON.parse(res.body));
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      id: 'fixture-gateway',
      module: 1,
      env: 'sandbox',
      kind: 'incident',
      passed: false,
    });
    expect(parsed[1]).toMatchObject({
      id: 'fixture-netns',
      module: 2,
      env: 'sandbox',
      kind: 'guided',
      passed: false,
    });
  });

  it('GET /api/labs/:id returns LabDetailResponse with not-started attempt', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/fixture-gateway');

    expect(res.statusCode).toBe(200);
    const parsed = LabDetailResponse.parse(JSON.parse(res.body));
    expect(parsed.id).toBe('fixture-gateway');
    expect(parsed.env).toBe('sandbox');
    expect(parsed.nodes).toEqual(['client', 'router', 'server']);
    expect(parsed.attempt).toEqual({
      started: false,
      hintLevel: 0,
      solutionShown: false,
      passed: false,
    });
    expect(parsed.lesson).toContain('gateway');
  });

  it('GET /api/labs/:id returns 400 on invalid lab id', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/INVALID_ID!');

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('GET /api/labs/:id returns 404 LAB_NOT_FOUND on unknown lab id', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/does-not-exist');

    expect(res.statusCode).toBe(404);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(LAB_ERROR_CODES.LAB_NOT_FOUND);
  });

  it('logs startup validation problems, keeps serving, and returns LAB_CATALOG_INVALID without re-scanning disk', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-routes-broken-'));
    const brokenLab = path.join(tmpRoot, 'm01', 'fixture-gateway');
    fs.mkdirSync(brokenLab, { recursive: true });
    fs.cpSync(path.join(FIXTURES_DIR, 'm01/fixture-gateway'), brokenLab, { recursive: true });
    fs.rmSync(path.join(brokenLab, 'lesson.md'));

    const prevEnv = process.env.NET_DOJO_LABS_DIR;
    process.env.NET_DOJO_LABS_DIR = tmpRoot;
    clearLabCache();

    const logged: Array<Record<string, unknown>> = [];
    const stream = new Writable({
      write(chunk, _encoding, cb) {
        for (const line of chunk.toString().split('\n')) {
          if (!line.trim()) continue;
          try {
            logged.push(JSON.parse(line) as Record<string, unknown>);
          } catch {
            // ignore non-json
          }
        }
        cb();
      },
    });

    try {
      const server = buildServer({ port: 4100, logger: { level: 'error', stream } });
      expect(logged.some((entry) => String(entry.file ?? '').endsWith('lesson.md'))).toBe(true);

      // Remove broken dir to prove requests use cached startup error and do not re-scan disk
      fs.rmSync(tmpRoot, { recursive: true, force: true });

      const listRes = await injectLocal(server, '/api/labs');
      expect(listRes.statusCode).toBe(503);
      expect(JSON.parse(listRes.body).error.code).toBe('LAB_CATALOG_INVALID');

      const detailRes = await injectLocal(server, '/api/labs/fixture-gateway');
      expect(detailRes.statusCode).toBe(503);
      expect(JSON.parse(detailRes.body).error.code).toBe('LAB_CATALOG_INVALID');
    } finally {
      if (prevEnv === undefined) delete process.env.NET_DOJO_LABS_DIR;
      else process.env.NET_DOJO_LABS_DIR = prevEnv;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('wires POST lab lifecycle routes, GET /api/progress, and DELETE /api/env/sandbox lock', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-routes-rt-'));
    const progressPath = path.join(tmpDir, 'progress.json');
    let checkPass = false;
    let holdStart: (() => void) | undefined;

    const runtime = new LabRuntime({
      progress: new ProgressStore(progressPath, { now: () => new Date('2026-12-16T08:00:00.000Z') }),
      sandbox: {
        containerName: 'net-dojo-test-routes',
        startSandbox: () =>
          new Promise<void>((resolve) => {
            if (holdStart) {
              holdStart = resolve;
            } else {
              resolve();
            }
          }),
      },
      evaluateChecks: async (checks) => ({
        allPassed: checkPass,
        checks: checks.map((c) => ({
          id: c.id,
          passed: checkPass,
          weight: c.weight,
          message: checkPass ? 'ok' : 'fail',
        })),
      }),
      createNodeRunner: () => async () => ({ code: 0, stdout: '', stderr: '' }),
      now: () => new Date('2026-12-16T08:00:00.000Z'),
    });
    setLabRuntime(runtime);

    try {
      const server = buildServer({ port: 4100 });

      // Start
      const startRes = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-gateway/start' });
      expect(startRes.statusCode).toBe(200);
      expect(LabStartResponse.parse(JSON.parse(startRes.body)).attempt.started).toBe(true);

      // Hint 1
      const hintRes = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-gateway/hints/1' });
      expect(hintRes.statusCode).toBe(200);
      expect(LabHintResponse.parse(JSON.parse(hintRes.body)).level).toBe(1);

      // Solution
      const solRes = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-gateway/solution' });
      expect(solRes.statusCode).toBe(200);
      expect(LabSolutionResponse.parse(JSON.parse(solRes.body)).attempt.solutionShown).toBe(true);

      // Check (pass)
      checkPass = true;
      const checkRes = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-gateway/check' });
      expect(checkRes.statusCode).toBe(200);
      const parsedCheck = LabCheckResponse.parse(JSON.parse(checkRes.body));
      expect(parsedCheck.allPassed).toBe(true);

      // GET /api/progress reflects pass
      const progRes = await injectLocal(server, '/api/progress');
      expect(progRes.statusCode).toBe(200);
      const prog = ProgressResponse.parse(JSON.parse(progRes.body));
      expect(prog.labs['fixture-gateway']?.passedAt).toBe('2026-12-16T08:00:00.000Z');
      expect(prog.labs['fixture-gateway']?.assisted).toBe(true);

      // GET /api/labs reflects passed: true
      const listRes = await injectLocal(server, '/api/labs');
      expect(LabListResponse.parse(JSON.parse(listRes.body))[0]?.passed).toBe(true);

      // Reset
      const resetRes = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-gateway/reset' });
      expect(resetRes.statusCode).toBe(200);
      expect(LabResetResponse.parse(JSON.parse(resetRes.body)).attempt.passed).toBe(false);

      // Unknown lab on POST -> 404
      const notFoundRes = await injectLocal(server, { method: 'POST', url: '/api/labs/no-such-lab/start' });
      expect(notFoundRes.statusCode).toBe(404);
      expect(JSON.parse(notFoundRes.body).error.code).toBe(LAB_ERROR_CODES.LAB_NOT_FOUND);

      // Busy lock blocks DELETE /api/env/sandbox with 409 LAB_BUSY
      holdStart = () => {};
      const pendingStart = injectLocal(server, { method: 'POST', url: '/api/labs/fixture-gateway/start' });
      // Wait a tick for startSandbox to be entered
      await new Promise((r) => setTimeout(r, 10));
      const delRes = await injectLocal(server, { method: 'DELETE', url: '/api/env/sandbox' });
      expect(delRes.statusCode).toBe(409);
      expect(JSON.parse(delRes.body).error.code).toBe(LAB_ERROR_CODES.LAB_BUSY);
      holdStart();
      await pendingStart;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('GET /api/progress returns 503 PROGRESS_STATE_UNREADABLE when progress file is corrupt', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-routes-corrupt-'));
    const progressPath = path.join(tmpDir, 'progress.json');
    fs.writeFileSync(progressPath, '{bad json', 'utf8');

    setLabRuntime(
      new LabRuntime({
        progress: new ProgressStore(progressPath, { logger: { error: () => {} } }),
      }),
    );

    try {
      const server = buildServer({ port: 4100 });
      const res = await injectLocal(server, '/api/progress');
      expect(res.statusCode).toBe(503);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(PROGRESS_STATE_UNREADABLE);
      expect(body.error.message).not.toContain('/');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
