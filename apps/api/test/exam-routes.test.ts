import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyReply } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  EXAM_ERROR_CODES,
  ExamCheckResponse,
  ExamResultsResponse,
  ExamSessionResponse,
} from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { ExamEngine, resetExamEngine, setExamEngine, type ExamEngineOptions } from '../src/exam/engine.js';
import { clearLabCache, reloadLabs, validateLabs } from '../src/labs/loader/index.js';
import { acquireSandboxLock, clearSandboxLock } from '../src/labs/runtime/lock.js';
import type { CreateRunnerFn } from '../src/labs/runtime/service.js';
import { examGateOpen } from '../src/routes/exam.js';
import { listRoutes } from '../src/routes/registry.js';
import { buildServer } from '../src/server/index.js';
import { injectLocal } from './helpers/inject.js';

const MOCKS_FIXTURE = path.join(findRepoRoot(), 'apps/api/test/fixtures/mocks');
const mocks = validateLabs(MOCKS_FIXTURE).mocks;
const MOCK_ID = mocks[0]!.id;

const tmpDirs: string[] = [];

function setupEngine(over: Partial<ExamEngineOptions> = {}) {
  clearSandboxLock();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-exam-routes-'));
  tmpDirs.push(dir);
  const file = path.join(dir, 'exam-session.json');
  const engine = new ExamEngine({
    getMocks: () => mocks,
    file,
    now: () => new Date('2026-12-16T10:00:00.000Z'),
    startSandbox: async () => {},
    deleteSandbox: async () => {},
    closeTerminals: () => {},
    onSandboxTaken: () => {},
    createNodeRunner: (() => ({})) as unknown as CreateRunnerFn,
    evaluateChecks: async (checks) => ({
      allPassed: true,
      checks: checks.map((c) => ({ id: c.id, passed: true, weight: c.weight, message: 'ok' })),
    }),
    logger: { error: () => {} },
    ...over,
  });
  setExamEngine(engine);
  return { engine, dir, file };
}

function fakeReply() {
  let status = 200;
  let body: unknown;
  const reply = {
    code(s: number) {
      status = s;
      return reply;
    },
    send(payload: unknown) {
      body = payload;
      return reply;
    },
  } as unknown as FastifyReply;
  return { reply, getStatus: () => status, getBody: () => body };
}

beforeEach(() => {
  reloadLabs(MOCKS_FIXTURE);
});

afterEach(() => {
  clearSandboxLock();
  resetExamEngine();
  clearLabCache();
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('exam route registry', () => {
  it('registers all 7 exam routes with mutating: true', () => {
    buildServer({ port: 4100 });
    const routes = listRoutes();
    const expected: Array<[string, string]> = [
      ['GET', '/api/exam/session'],
      ['GET', '/api/exam/results'],
      ['POST', '/api/exam/start'],
      ['POST', '/api/exam/switch'],
      ['POST', '/api/exam/check'],
      ['POST', '/api/exam/submit'],
      ['POST', '/api/exam/abandon'],
    ];
    for (const [method, url] of expected) {
      const found = routes.find((r) => r.method === method && r.path === url);
      expect(found, `${method} ${url} should be registered`).toBeDefined();
      expect(found?.mutating).toBe(true);
    }
  });
});

describe('exam routes via injectLocal', () => {
  it('GET /api/exam/session returns 200 and maps unreadable file to 503 EXAM_STATE_UNREADABLE', async () => {
    const { file } = setupEngine();
    const server = buildServer({ port: 4100 });

    const okRes = await injectLocal(server, '/api/exam/session');
    expect(okRes.statusCode).toBe(200);
    expect(ExamSessionResponse.parse(JSON.parse(okRes.body))).toEqual({ session: null, starting: null });

    fs.writeFileSync(file, '{corrupt', 'utf8');
    const errRes = await injectLocal(server, '/api/exam/session');
    expect(errRes.statusCode).toBe(503);
    expect(JSON.parse(errRes.body).error.code).toBe(ERROR_CODES.EXAM_STATE_UNREADABLE);
  });

  it('GET /api/exam/results returns 200 with results and maps unreadable file to 503', async () => {
    const { engine, file } = setupEngine();
    const server = buildServer({ port: 4100 });

    const emptyRes = await injectLocal(server, '/api/exam/results');
    expect(emptyRes.statusCode).toBe(200);
    expect(ExamResultsResponse.parse(JSON.parse(emptyRes.body))).toEqual({ results: [] });

    engine.start(MOCK_ID);
    await engine.whenStarted();
    await engine.submit();

    const filledRes = await injectLocal(server, '/api/exam/results');
    expect(filledRes.statusCode).toBe(200);
    expect(ExamResultsResponse.parse(JSON.parse(filledRes.body)).results).toHaveLength(1);

    fs.writeFileSync(file, '{corrupt', 'utf8');
    const errRes = await injectLocal(server, '/api/exam/results');
    expect(errRes.statusCode).toBe(503);
    expect(JSON.parse(errRes.body).error.code).toBe(ERROR_CODES.EXAM_STATE_UNREADABLE);
  });

  it('POST /api/exam/start returns 202, validates body (400), and maps 404/409/503', async () => {
    const { engine, file } = setupEngine();
    const server = buildServer({ port: 4100 });

    // Invalid mock id -> 400
    const badId = await injectLocal(server, { method: 'POST', url: '/api/exam/start', payload: { mock: 'BAD_ID!' } });
    expect(badId.statusCode).toBe(400);
    expect(JSON.parse(badId.body).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);

    // Extra field -> 400
    const extraField = await injectLocal(server, {
      method: 'POST',
      url: '/api/exam/start',
      payload: { mock: MOCK_ID, extra: true },
    });
    expect(extraField.statusCode).toBe(400);
    expect(JSON.parse(extraField.body).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);

    // Unknown mock -> 404 EXAM_MOCK_NOT_FOUND
    const notFound = await injectLocal(server, {
      method: 'POST',
      url: '/api/exam/start',
      payload: { mock: 'unknown-mock' },
    });
    expect(notFound.statusCode).toBe(404);
    expect(JSON.parse(notFound.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_MOCK_NOT_FOUND);

    // Busy lock -> 409 EXAM_BUSY
    const release = acquireSandboxLock();
    const busy = await injectLocal(server, { method: 'POST', url: '/api/exam/start', payload: { mock: MOCK_ID } });
    release();
    expect(busy.statusCode).toBe(409);
    expect(JSON.parse(busy.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_BUSY);

    // Valid start -> 202
    const started = await injectLocal(server, { method: 'POST', url: '/api/exam/start', payload: { mock: MOCK_ID } });
    expect(started.statusCode).toBe(202);
    expect(ExamSessionResponse.parse(JSON.parse(started.body)).starting?.mock).toBe(MOCK_ID);
    await engine.whenStarted();

    // Start while active -> 409 EXAM_ACTIVE
    const activeErr = await injectLocal(server, { method: 'POST', url: '/api/exam/start', payload: { mock: MOCK_ID } });
    expect(activeErr.statusCode).toBe(409);
    expect(JSON.parse(activeErr.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_ACTIVE);

    // Corrupt file -> 503
    fs.writeFileSync(file, '{corrupt', 'utf8');
    const unreadable = await injectLocal(server, { method: 'POST', url: '/api/exam/start', payload: { mock: MOCK_ID } });
    expect(unreadable.statusCode).toBe(503);
    expect(JSON.parse(unreadable.body).error.code).toBe(ERROR_CODES.EXAM_STATE_UNREADABLE);
  });

  it('POST /api/exam/switch returns 200, validates body (400), and maps 404/409/503', async () => {
    const { engine, file } = setupEngine();
    const server = buildServer({ port: 4100 });

    // No active exam -> 409 EXAM_NOT_ACTIVE
    const notActive = await injectLocal(server, {
      method: 'POST',
      url: '/api/exam/switch',
      payload: { lab: 'i2-missing-addr' },
    });
    expect(notActive.statusCode).toBe(409);
    expect(JSON.parse(notActive.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_NOT_ACTIVE);

    // Invalid lab id -> 400
    const badId = await injectLocal(server, {
      method: 'POST',
      url: '/api/exam/switch',
      payload: { lab: '../escape' },
    });
    expect(badId.statusCode).toBe(400);
    expect(JSON.parse(badId.body).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);

    engine.start(MOCK_ID);
    await engine.whenStarted();

    // Unknown incident -> 404 EXAM_INCIDENT_NOT_FOUND
    const notFound = await injectLocal(server, {
      method: 'POST',
      url: '/api/exam/switch',
      payload: { lab: 'not-in-mock' },
    });
    expect(notFound.statusCode).toBe(404);
    expect(JSON.parse(notFound.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_INCIDENT_NOT_FOUND);

    // Valid switch -> 200
    const ok = await injectLocal(server, {
      method: 'POST',
      url: '/api/exam/switch',
      payload: { lab: 'i2-missing-addr' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ExamSessionResponse.parse(JSON.parse(ok.body)).session?.current).toBe('i2-missing-addr');

    // Corrupt file -> 503
    fs.writeFileSync(file, '{corrupt', 'utf8');
    const unreadable = await injectLocal(server, {
      method: 'POST',
      url: '/api/exam/switch',
      payload: { lab: 'i2-missing-addr' },
    });
    expect(unreadable.statusCode).toBe(503);
    expect(JSON.parse(unreadable.body).error.code).toBe(ERROR_CODES.EXAM_STATE_UNREADABLE);
  });

  it('POST /api/exam/check returns 200, validates empty body (400), and maps 409/503', async () => {
    const { engine, file } = setupEngine();
    const server = buildServer({ port: 4100 });

    const badBody = await injectLocal(server, { method: 'POST', url: '/api/exam/check', payload: { extra: 1 } });
    expect(badBody.statusCode).toBe(400);
    expect(JSON.parse(badBody.body).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);

    const notActive = await injectLocal(server, { method: 'POST', url: '/api/exam/check', payload: {} });
    expect(notActive.statusCode).toBe(409);
    expect(JSON.parse(notActive.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_NOT_ACTIVE);

    engine.start(MOCK_ID);
    await engine.whenStarted();

    const release = acquireSandboxLock();
    const busy = await injectLocal(server, { method: 'POST', url: '/api/exam/check', payload: {} });
    release();
    expect(busy.statusCode).toBe(409);
    expect(JSON.parse(busy.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_BUSY);

    const ok = await injectLocal(server, { method: 'POST', url: '/api/exam/check', payload: {} });
    expect(ok.statusCode).toBe(200);
    expect(ExamCheckResponse.parse(JSON.parse(ok.body)).lab).toBe('i1-missing-addr');

    fs.writeFileSync(file, '{corrupt', 'utf8');
    const unreadable = await injectLocal(server, { method: 'POST', url: '/api/exam/check', payload: {} });
    expect(unreadable.statusCode).toBe(503);
    expect(JSON.parse(unreadable.body).error.code).toBe(ERROR_CODES.EXAM_STATE_UNREADABLE);
  });

  it('POST /api/exam/submit returns 200, validates empty body (400), and maps 409/503', async () => {
    const { engine, file } = setupEngine();
    const server = buildServer({ port: 4100 });

    const badBody = await injectLocal(server, { method: 'POST', url: '/api/exam/submit', payload: { extra: 1 } });
    expect(badBody.statusCode).toBe(400);
    expect(JSON.parse(badBody.body).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);

    const notActive = await injectLocal(server, { method: 'POST', url: '/api/exam/submit', payload: {} });
    expect(notActive.statusCode).toBe(409);
    expect(JSON.parse(notActive.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_NOT_ACTIVE);

    engine.start(MOCK_ID);
    await engine.whenStarted();

    const release = acquireSandboxLock();
    const busy = await injectLocal(server, { method: 'POST', url: '/api/exam/submit', payload: {} });
    release();
    expect(busy.statusCode).toBe(409);
    expect(JSON.parse(busy.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_BUSY);

    const ok = await injectLocal(server, { method: 'POST', url: '/api/exam/submit', payload: {} });
    expect(ok.statusCode).toBe(200);
    expect(ExamSessionResponse.parse(JSON.parse(ok.body)).session?.status).toBe('locked');

    fs.writeFileSync(file, '{corrupt', 'utf8');
    const unreadable = await injectLocal(server, { method: 'POST', url: '/api/exam/submit', payload: {} });
    expect(unreadable.statusCode).toBe(503);
    expect(JSON.parse(unreadable.body).error.code).toBe(ERROR_CODES.EXAM_STATE_UNREADABLE);
  });

  it('POST /api/exam/abandon returns 200, validates empty body (400), and maps 409/503', async () => {
    const { engine, file } = setupEngine();
    const server = buildServer({ port: 4100 });

    const badBody = await injectLocal(server, { method: 'POST', url: '/api/exam/abandon', payload: { extra: 1 } });
    expect(badBody.statusCode).toBe(400);
    expect(JSON.parse(badBody.body).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);

    const notActive = await injectLocal(server, { method: 'POST', url: '/api/exam/abandon', payload: {} });
    expect(notActive.statusCode).toBe(409);
    expect(JSON.parse(notActive.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_NOT_ACTIVE);

    engine.start(MOCK_ID);
    await engine.whenStarted();

    const release = acquireSandboxLock();
    const busy = await injectLocal(server, { method: 'POST', url: '/api/exam/abandon', payload: {} });
    release();
    expect(busy.statusCode).toBe(409);
    expect(JSON.parse(busy.body).error.code).toBe(EXAM_ERROR_CODES.EXAM_BUSY);

    const ok = await injectLocal(server, { method: 'POST', url: '/api/exam/abandon', payload: {} });
    expect(ok.statusCode).toBe(200);
    expect(ExamSessionResponse.parse(JSON.parse(ok.body)).session).toBeNull();

    fs.writeFileSync(file, '{corrupt', 'utf8');
    const unreadable = await injectLocal(server, { method: 'POST', url: '/api/exam/abandon', payload: {} });
    expect(unreadable.statusCode).toBe(503);
    expect(JSON.parse(unreadable.body).error.code).toBe(ERROR_CODES.EXAM_STATE_UNREADABLE);
  });
});

describe('examGateOpen', () => {
  it('blocks with 409 EXAM_IN_PROGRESS while starting or active, allows when idle or locked, and maps unreadable file to 503', async () => {
    let releaseStart!: () => void;
    const gate = new Promise<void>((r) => (releaseStart = r));
    const { engine, file } = setupEngine({
      startSandbox: async () => {
        await gate;
      },
    });

    // Idle -> open
    expect(examGateOpen(fakeReply().reply)).toBe(true);

    // Starting -> 409 EXAM_IN_PROGRESS
    engine.start(MOCK_ID);
    const startingReply = fakeReply();
    expect(examGateOpen(startingReply.reply)).toBe(false);
    expect(startingReply.getStatus()).toBe(409);
    expect(startingReply.getBody()).toMatchObject({ error: { code: ERROR_CODES.EXAM_IN_PROGRESS } });

    // Active -> 409 EXAM_IN_PROGRESS
    releaseStart();
    await engine.whenStarted();
    const activeReply = fakeReply();
    expect(examGateOpen(activeReply.reply)).toBe(false);
    expect(activeReply.getStatus()).toBe(409);
    expect(activeReply.getBody()).toMatchObject({ error: { code: ERROR_CODES.EXAM_IN_PROGRESS } });

    // After submit -> open
    await engine.submit();
    expect(examGateOpen(fakeReply().reply)).toBe(true);

    // Corrupt file -> 503 EXAM_STATE_UNREADABLE
    fs.writeFileSync(file, '{corrupt', 'utf8');
    const corruptReply = fakeReply();
    expect(examGateOpen(corruptReply.reply)).toBe(false);
    expect(corruptReply.getStatus()).toBe(503);
    expect(corruptReply.getBody()).toMatchObject({ error: { code: ERROR_CODES.EXAM_STATE_UNREADABLE } });
  });
});
