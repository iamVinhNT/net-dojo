import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { EXAM_ERROR_CODES } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { ExamEngine, type ExamEngineOptions } from '../src/exam/engine.js';
import { validateLabs } from '../src/labs/loader/index.js';
import { acquireSandboxLock, clearSandboxLock } from '../src/labs/runtime/lock.js';
import { LabBusyError } from '../src/labs/runtime/errors.js';
import type { CreateRunnerFn, EvaluateChecksFn } from '../src/labs/runtime/service.js';

// Regressions from the Task 6/7a review (round 1): expiry while the sandbox lock is held, and
// abandon racing the final grading. The broad engine tests live in the other exam-*.test.ts files.

const mocks = validateLabs(path.join(findRepoRoot(), 'apps/api/test/fixtures/mocks')).mocks;
const tmpDirs: string[] = [];

afterEach(() => {
  clearSandboxLock();
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function engine(over: Partial<ExamEngineOptions> = {}) {
  clearSandboxLock();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-exam-'));
  tmpDirs.push(dir);
  let t = Date.parse('2026-12-16T10:00:00Z');
  const errors: string[] = [];
  const e = new ExamEngine({
    getMocks: () => mocks,
    file: path.join(dir, 'exam-session.json'),
    now: () => new Date(t),
    startSandbox: async () => {},
    deleteSandbox: async () => {},
    closeTerminals: () => {},
    onSandboxTaken: () => {},
    createNodeRunner: (() => ({})) as unknown as CreateRunnerFn,
    logger: { error: (_o, msg) => errors.push(msg) },
    ...over,
  });
  return { e, advance: (ms: number) => (t += ms), errors };
}

function heldChecks(): { evaluateChecks: EvaluateChecksFn; release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const evaluateChecks = (async () => {
    await gate;
    return { checks: [] };
  }) as unknown as EvaluateChecksFn;
  return { evaluateChecks, release };
}

const tick = () => new Promise((r) => setTimeout(r, 10));

it('past the deadline while a check holds the lock, session() answers instead of 409', async () => {
  const held = heldChecks();
  const { e, advance } = engine({ evaluateChecks: held.evaluateChecks });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  const check = e.check();
  await tick();
  advance(61 * 60_000);
  const res = await e.session();
  expect(res.session?.status).toBe('active');
  expect(res.session?.remainingSeconds).toBe(0);
  held.release();
  await check;
  // Once the lock is free the session locks as 'time'.
  const after = await e.session();
  expect(after.session?.status).toBe('locked');
  expect(after.session?.result?.reason).toBe('time');
});

it('abandon during the final grading is refused and does not resurrect the session', async () => {
  const held = heldChecks();
  const { e } = engine({ evaluateChecks: held.evaluateChecks });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  const submit = e.submit();
  await tick();
  await expect(e.abandon()).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_BUSY, statusCode: 409 });
  held.release();
  await submit;
  expect((await e.session()).session?.status).toBe('locked');
  expect((await e.results()).results).toHaveLength(1);
});

it('past the deadline the exam no longer owns the sandbox for new shells', async () => {
  const { e, advance } = engine({ evaluateChecks: heldChecks().evaluateChecks });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  expect(e.owner()).not.toBeNull();
  advance(60 * 60_000);
  expect(e.owner()).toBeNull();
  // The gate stays closed until the session is graded.
  expect(e.gateClosed()).toBe(true);
});

it('a failed Start removes the half-built sandbox and creates no session', async () => {
  let removed = 0;
  const { e } = engine({
    startSandbox: async () => {
      throw new Error('boom');
    },
    deleteSandbox: async () => {
      removed++;
    },
  });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  const res = await e.session();
  expect(removed).toBe(1);
  expect(res.session).toBeNull();
  expect(res.starting?.state).toBe('failed');
});

// Stage B hardening (docs/specs/2026-12-17-stage-b-hardening.md AC1-AC5).

it('AC1: Submit past the deadline while a check holds the lock answers 409 EXAM_BUSY', async () => {
  const held = heldChecks();
  const { e, advance } = engine({ evaluateChecks: held.evaluateChecks });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  const check = e.check();
  await tick();
  advance(61 * 60_000);
  await expect(e.submit()).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_BUSY, statusCode: 409 });
  held.release();
  await check.catch(() => undefined);
});

it('AC2: no new shell opens while the final grading runs', async () => {
  const held = heldChecks();
  const { e } = engine({ evaluateChecks: held.evaluateChecks });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  const submit = e.submit();
  await tick();
  expect(e.owner()).toBeNull();
  held.release();
  await submit;
  expect(e.owner()).toBeNull();
});

it('AC2: past the deadline with the lock held, terminals close at once', async () => {
  const held = heldChecks();
  let closed = 0;
  const { e, advance } = engine({ evaluateChecks: held.evaluateChecks, closeTerminals: () => void closed++ });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  const before = closed;
  const check = e.check();
  await tick();
  advance(61 * 60_000);
  await e.session();
  expect(closed).toBeGreaterThan(before);
  held.release();
  await check.catch(() => undefined);
});

it('AC3: switch past the deadline grades as time and answers EXAM_NOT_ACTIVE', async () => {
  const { e, advance } = engine({ evaluateChecks: (async () => ({ checks: [] })) as unknown as EvaluateChecksFn });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  advance(61 * 60_000);
  const second = mocks[0]!.labs[1]!.id;
  await expect(e.switch(second)).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE });
  const after = await e.session();
  expect(after.session?.status).toBe('locked');
  expect(after.session?.result?.reason).toBe('time');
});

it('AC4: a session whose mock disappeared ends like Abandon and opens the gate', async () => {
  let list = mocks;
  let removed = 0;
  let closed = 0;
  const { e } = engine({
    getMocks: () => list,
    deleteSandbox: async () => void removed++,
    closeTerminals: () => void closed++,
  });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  list = [];
  const closedBefore = closed;
  expect(e.gateClosed()).toBe(false);
  const res = await e.session();
  expect(res.session).toBeNull();
  expect((await e.results()).results).toHaveLength(0);
  expect(removed).toBe(1);
  expect(closed).toBeGreaterThan(closedBefore);
});

it('AC4: orphan cleanup holds the sandbox lock while terminals close, so a lab Start cannot slip in', async () => {
  let list = mocks;
  let removed = 0;
  let finishClose!: () => void;
  let closing = false;
  const { e } = engine({
    getMocks: () => list,
    deleteSandbox: async () => void removed++,
    closeTerminals: () => {
      if (list.length > 0) return;
      closing = true;
      return new Promise<void>((r) => (finishClose = r));
    },
  });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  list = [];
  expect(e.gateClosed()).toBe(false);
  await tick();
  expect(closing).toBe(true);
  expect(() => acquireSandboxLock()).toThrowError(LabBusyError);
  finishClose();
  await e.session();
  expect(removed).toBe(1);
  acquireSandboxLock()();
});

it('AC4: an orphan found while the lock is held ends the session but leaves the sandbox to the holder', async () => {
  let list = mocks;
  let removed = 0;
  const { e } = engine({ getMocks: () => list, deleteSandbox: async () => void removed++ });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  const release = acquireSandboxLock();
  list = [];
  expect(e.gateClosed()).toBe(false);
  expect((await e.session()).session).toBeNull();
  expect(removed).toBe(0);
  release();
});

it('AC5: the sandbox is removed once after Submit, after time-out and after Abandon', async () => {
  const evaluateChecks = (async () => ({ checks: [] })) as unknown as EvaluateChecksFn;
  for (const end of ['submit', 'time', 'abandon'] as const) {
    let removed = 0;
    const { e, advance } = engine({ evaluateChecks, deleteSandbox: async () => void removed++ });
    e.start(mocks[0]!.id);
    await e.whenStarted();
    if (end === 'submit') await e.submit();
    if (end === 'abandon') await e.abandon();
    if (end === 'time') {
      advance(61 * 60_000);
      await e.session();
    }
    await e.session();
    expect(removed, end).toBe(1);
  }
});

it('AC5: a failed sandbox removal is logged and the result is still saved', async () => {
  const evaluateChecks = (async () => ({ checks: [] })) as unknown as EvaluateChecksFn;
  const { e, errors } = engine({
    evaluateChecks,
    deleteSandbox: async () => {
      throw new Error('docker down');
    },
  });
  e.start(mocks[0]!.id);
  await e.whenStarted();
  await e.submit();
  expect((await e.results()).results).toHaveLength(1);
  expect(errors.some((m) => /sandbox/i.test(m))).toBe(true);
});
