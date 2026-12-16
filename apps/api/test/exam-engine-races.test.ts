import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { EXAM_ERROR_CODES } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { ExamEngine, type ExamEngineOptions } from '../src/exam/engine.js';
import { validateLabs } from '../src/labs/loader/index.js';
import { clearSandboxLock } from '../src/labs/runtime/lock.js';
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
