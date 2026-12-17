import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES, EXAM_ERROR_CODES, ExamSessionResponse, type Check, type CheckResult } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { ExamEngine, floorScore, reachesThreshold, type ExamEngineOptions } from '../src/exam/engine.js';
import { validateLabs, type LoadedMock } from '../src/labs/loader/index.js';
import { acquireSandboxLock, clearSandboxLock } from '../src/labs/runtime/lock.js';
import type { CreateRunnerFn, EvaluateChecksFn } from '../src/labs/runtime/service.js';

const mocks = validateLabs(path.join(findRepoRoot(), 'apps/api/test/fixtures/mocks')).mocks;
const MOCK_ID = mocks[0]!.id;
const tmpDirs: string[] = [];

afterEach(() => {
  clearSandboxLock();
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function createEngine(over: Partial<ExamEngineOptions> = {}) {
  clearSandboxLock();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-exam-unit-'));
  tmpDirs.push(dir);
  const file = over.file ?? path.join(dir, 'exam-session.json');
  let t = Date.parse('2026-12-16T10:00:00.000Z');
  const errors: Array<{ obj: unknown; msg: string }> = [];
  const e = new ExamEngine({
    getMocks: () => mocks,
    file,
    now: () => new Date(t),
    startSandbox: async () => {},
    deleteSandbox: async () => {},
    closeTerminals: () => {},
    onSandboxTaken: () => {},
    createNodeRunner: (() => ({})) as unknown as CreateRunnerFn,
    evaluateChecks: async (checks) => ({
      allPassed: true,
      checks: checks.map((c) => ({ id: c.id, passed: true, weight: c.weight, message: 'ok' })),
    }),
    logger: { error: (obj, msg) => errors.push({ obj, msg }) },
    ...over,
  });
  return {
    e,
    dir,
    file,
    advance: (ms: number) => {
      t += ms;
    },
    now: () => new Date(t),
    errors,
  };
}

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function passAllChecks(): EvaluateChecksFn {
  return async (checks) => ({
    allPassed: true,
    checks: checks.map((c) => ({ id: c.id, passed: true, weight: c.weight, message: 'ok' })),
  });
}

describe('ExamEngine start', () => {
  it('enters starting with progress {done, total}, then becomes active when sandbox finishes', async () => {
    const gate = deferred();
    let terminalsClosed = 0;
    let sandboxTaken = 0;
    const { e } = createEngine({
      closeTerminals: () => {
        terminalsClosed++;
      },
      onSandboxTaken: () => {
        sandboxTaken++;
      },
      startSandbox: async (labs, onLabReady) => {
        onLabReady(3);
        await gate.promise;
        onLabReady(labs.length);
      },
    });

    const initial = e.start(MOCK_ID);
    expect(ExamSessionResponse.parse(initial)).toBeTruthy();
    expect(initial.session).toBeNull();
    expect(initial.starting).toMatchObject({ mock: MOCK_ID, state: 'running', total: 8 });

    // Wait a couple of microtasks so startSandbox has called onLabReady(3) and awaits gate
    await Promise.resolve();
    await Promise.resolve();
    const mid = await e.session();
    expect(mid.session).toBeNull();
    expect(mid.starting).toEqual({ mock: MOCK_ID, state: 'running', done: 3, total: 8 });
    expect(terminalsClosed).toBe(1);
    expect(sandboxTaken).toBe(1);

    gate.resolve();
    await e.whenStarted();

    const active = await e.session();
    expect(active.starting).toBeNull();
    expect(active.session).toMatchObject({
      mock: MOCK_ID,
      status: 'active',
      current: 'i1-missing-addr',
      remainingSeconds: 3600,
      result: null,
    });
    expect(active.session?.incidents).toHaveLength(8);
    expect(active.session?.incidents.every((inc) => inc.lastCheck === null)).toBe(true);
  });

  it('rejects start with 409 EXAM_ACTIVE while starting or active', async () => {
    const gate = deferred();
    const { e } = createEngine({
      startSandbox: async () => {
        await gate.promise;
      },
    });

    e.start(MOCK_ID);
    expect(() => e.start(MOCK_ID)).toThrowError(expect.objectContaining({ code: EXAM_ERROR_CODES.EXAM_ACTIVE, statusCode: 409 }));

    gate.resolve();
    await e.whenStarted();

    expect(() => e.start(MOCK_ID)).toThrowError(expect.objectContaining({ code: EXAM_ERROR_CODES.EXAM_ACTIVE, statusCode: 409 }));
  });

  it('rejects unknown mock with 404 EXAM_MOCK_NOT_FOUND', () => {
    const { e } = createEngine();
    expect(() => e.start('does-not-exist')).toThrowError(
      expect.objectContaining({ code: EXAM_ERROR_CODES.EXAM_MOCK_NOT_FOUND, statusCode: 404 }),
    );
  });

  it('rejects start with 409 EXAM_BUSY when sandbox lock is held', () => {
    const { e } = createEngine();
    const release = acquireSandboxLock();
    try {
      expect(() => e.start(MOCK_ID)).toThrowError(expect.objectContaining({ code: EXAM_ERROR_CODES.EXAM_BUSY, statusCode: 409 }));
    } finally {
      release();
    }
  });

  it('records redacted failed starting state on start error and allows a subsequent start', async () => {
    let fail = true;
    const { e } = createEngine({
      startSandbox: async () => {
        if (fail) throw new Error('/secret/host/path/failed');
      },
    });

    e.start(MOCK_ID);
    await e.whenStarted();

    const afterFail = await e.session();
    expect(afterFail.session).toBeNull();
    expect(afterFail.starting?.state).toBe('failed');
    expect(afterFail.starting?.error).toBeTruthy();
    expect(afterFail.starting?.error).not.toContain('/secret/host/path');

    fail = false;
    const retry = e.start(MOCK_ID);
    expect(retry.starting?.state).toBe('running');
    await e.whenStarted();
    const afterSuccess = await e.session();
    expect(afterSuccess.starting).toBeNull();
    expect(afterSuccess.session?.status).toBe('active');
  });
});

describe('ExamEngine switch', () => {
  it('switches current incident within the active mock', async () => {
    const { e } = createEngine();
    e.start(MOCK_ID);
    await e.whenStarted();

    const switched = await e.switch('i4-missing-addr');
    expect(switched.session?.current).toBe('i4-missing-addr');
  });

  it('rejects unknown incident id with 404 EXAM_INCIDENT_NOT_FOUND', async () => {
    const { e } = createEngine();
    e.start(MOCK_ID);
    await e.whenStarted();

    await expect(e.switch('not-in-mock')).rejects.toThrowError(
      expect.objectContaining({ code: EXAM_ERROR_CODES.EXAM_INCIDENT_NOT_FOUND, statusCode: 404 }),
    );
  });

  it('rejects switch with 409 EXAM_NOT_ACTIVE when no exam is active or after lock', async () => {
    const { e } = createEngine();
    await expect(e.switch('i1-missing-addr')).rejects.toThrowError(
      expect.objectContaining({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, statusCode: 409 }),
    );

    e.start(MOCK_ID);
    await e.whenStarted();
    await e.submit();

    await expect(e.switch('i2-missing-addr')).rejects.toThrowError(
      expect.objectContaining({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, statusCode: 409 }),
    );
  });
});

describe('ExamEngine check', () => {
  it('grades only the current incident, stores lastCheck, and preserves it across switch away and back (AC20)', async () => {
    const evaluatedCheckIds: string[][] = [];
    const { e, advance } = createEngine({
      evaluateChecks: async (checks) => {
        evaluatedCheckIds.push(checks.map((c) => c.id));
        return {
          allPassed: true,
          checks: checks.map((c) => ({ id: c.id, passed: true, weight: c.weight, message: 'ping ok' })),
        };
      },
    });

    e.start(MOCK_ID);
    await e.whenStarted();
    await e.switch('i2-missing-addr');
    advance(5_000);

    const checkRes = await e.check();
    expect(evaluatedCheckIds).toEqual([['icmp-a-b']]);
    expect(checkRes.lab).toBe('i2-missing-addr');
    expect(checkRes.checkedAt).toBe('2026-12-16T10:00:05.000Z');
    expect(checkRes.checks).toEqual([{ id: 'icmp-a-b', passed: true, weight: 1, message: 'ping ok' }]);

    // Switch away to i5 and back to i2: lastCheck is kept on i2 and null on others
    await e.switch('i5-missing-addr');
    const whileAway = await e.session();
    expect(whileAway.session?.current).toBe('i5-missing-addr');
    expect(whileAway.session?.incidents[1]?.lastCheck).toEqual({
      at: '2026-12-16T10:00:05.000Z',
      checks: checkRes.checks,
    });
    expect(whileAway.session?.incidents[4]?.lastCheck).toBeNull();

    await e.switch('i2-missing-addr');
    const back = await e.session();
    expect(back.session?.incidents[1]?.lastCheck).toEqual({
      at: '2026-12-16T10:00:05.000Z',
      checks: checkRes.checks,
    });
  });

  it('rejects check with 409 EXAM_NOT_ACTIVE when no exam is active', async () => {
    const { e } = createEngine();
    await expect(e.check()).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, statusCode: 409 });
  });
});

describe('ExamEngine submit', () => {
  it('locks and grades with incident weights and sets pass according to passPercent (70%)', async () => {
    // fixture-mock has weights [1,1,1,1,1,1,1,2] (total = 9).
    // Passing i1..i6 (6/9 = 66.66%) -> fail; passing i1..i5 + i8 (7/9 = 77.77%) -> pass.
    let passingLabs = new Set(['i1-missing-addr', 'i2-missing-addr', 'i3-missing-addr', 'i4-missing-addr', 'i5-missing-addr', 'i6-missing-addr']);
    const { e, advance } = createEngine({
      evaluateChecks: async (checks) => {
        // Identify lab via check.from (e.g. 'i1-a' -> 'i1-missing-addr')
        const first = checks[0] as Check & { from?: string };
        const prefix = first.from?.split('-')[0] ?? '';
        const passed = passingLabs.has(`${prefix}-missing-addr`);
        return {
          allPassed: passed,
          checks: checks.map((c) => ({ id: c.id, passed, weight: c.weight, message: passed ? 'ok' : 'fail' })),
        };
      },
    });

    e.start(MOCK_ID);
    await e.whenStarted();
    advance(120_000);
    const failRes = await e.submit();
    expect(failRes.session?.status).toBe('locked');
    expect(failRes.session?.remainingSeconds).toBe(0);
    expect(failRes.session?.result).toMatchObject({
      mock: MOCK_ID,
      reason: 'submit',
      score: 66.66,
      passPercent: 70,
      pass: false,
    });

    // Start a second session and pass 7/9 = 77.77% (rounded down) (>= 70%)
    passingLabs = new Set(['i1-missing-addr', 'i2-missing-addr', 'i3-missing-addr', 'i4-missing-addr', 'i5-missing-addr', 'i8-missing-addr']);
    e.start(MOCK_ID);
    await e.whenStarted();
    const passRes = await e.submit();
    expect(passRes.session?.result).toMatchObject({
      reason: 'submit',
      score: 77.77,
      passPercent: 70,
      pass: true,
    });

    // Results are newest first
    const allResults = await e.results();
    expect(allResults.results.map((r) => r.score)).toEqual([77.77, 66.66]);
  });

  it('marks checks that throw during final grading as failed with error: true (AC23)', async () => {
    const { e } = createEngine({
      evaluateChecks: async (checks) => {
        const first = checks[0] as Check & { from?: string };
        if (first.from?.startsWith('i1-')) throw new Error('sandbox container gone');
        return {
          allPassed: true,
          checks: checks.map((c) => ({ id: c.id, passed: true, weight: c.weight, message: 'ok' })),
        };
      },
    });

    e.start(MOCK_ID);
    await e.whenStarted();
    const res = await e.submit();
    const inc1 = res.session?.result?.incidents[0];
    expect(inc1?.passed).toBe(false);
    expect(inc1?.score).toBe(0);
    expect(inc1?.checks[0]).toMatchObject({ passed: false, error: true, message: 'Could not run this check' });
    // Remaining 8/9 weight passed -> 88.888...%, rounded down
    expect(res.session?.result?.score).toBe(88.88);
    expect(res.session?.result?.pass).toBe(true);
  });

  it('gives guard checks (atStart: pass) no score: an untouched incident scores 0', async () => {
    const baseMock = mocks[0]!;
    const lab1 = baseMock.labs[0]!;
    const customMock: LoadedMock = {
      ...baseMock,
      labs: [
        {
          ...lab1,
          checks: [
            lab1.checks[0]!,
            {
              ...lab1.checks[0]!,
              id: 'baseline-kept',
              atStart: 'pass',
            },
          ],
        },
        ...baseMock.labs.slice(1),
      ],
    };

    // Learner fixed nothing: only the guard passes, and guards earn nothing.
    const { e } = createEngine({
      getMocks: () => [customMock],
      evaluateChecks: async (checks) => ({
        allPassed: false,
        checks: checks.map((c): CheckResult => ({
          id: c.id,
          passed: c.atStart === 'pass',
          weight: c.weight,
          message: c.atStart === 'pass' ? 'baseline ok' : 'still broken',
        })),
      }),
    });

    e.start(customMock.id);
    await e.whenStarted();
    const res = await e.submit();
    const inc1 = res.session?.result?.incidents[0];
    expect(inc1?.score).toBe(0);
    expect(inc1?.passed).toBe(false);
    expect(inc1?.checks.find((c) => c.id === 'baseline-kept')?.passed).toBe(true);
    expect(res.session?.result?.score).toBe(0);
    expect(res.session?.result?.pass).toBe(false);
  });

  it('zeroes an incident whose guard check fails, even when the fix checks pass', async () => {
    const baseMock = mocks[0]!;
    const lab1 = baseMock.labs[0]!;
    const guardMock: LoadedMock = {
      ...baseMock,
      labs: [{ ...lab1, checks: [lab1.checks[0]!, { ...lab1.checks[0]!, id: 'baseline-kept', atStart: 'pass' }] }, ...baseMock.labs.slice(1)],
    };
    // Every fix check passes everywhere; i1's guard is broken (a shortcut such as opening the firewall).
    const { e } = createEngine({
      getMocks: () => [guardMock],
      evaluateChecks: async (checks) => ({
        allPassed: false,
        checks: checks.map((c): CheckResult => ({ id: c.id, passed: c.id !== 'baseline-kept', weight: c.weight, message: 'x' })),
      }),
    });

    e.start(guardMock.id);
    await e.whenStarted();
    const res = await e.submit();
    const inc1 = res.session?.result?.incidents[0];
    expect(inc1).toMatchObject({ score: 0, passed: false, guardBroken: true });
    expect(res.session?.result?.incidents.slice(1).every((inc) => inc.score === 100 && inc.passed && inc.guardBroken === false)).toBe(true);
    // fixture weights [1,1,1,1,1,1,1,2]: 8 of 9 -> 88.888...%, stored rounded down (AC7)
    expect(res.session?.result?.score).toBe(88.88);
  });

  it('compares the unrounded score with passPercent: 69.9955% does not pass 70%', async () => {
    const baseMock = mocks[0]!;
    const lab6 = baseMock.labs[5]!;
    // i1..i5 pass, i6 earns 14991/25000 = 59.964%, i7 and i8 fail: (500 + 59.964) / 8 = 69.9955.
    const nearMock: LoadedMock = {
      ...baseMock,
      incidents: baseMock.incidents.map((inc) => ({ ...inc, weight: 1 })),
      labs: baseMock.labs.map((lab, i) =>
        i === 5 ? { ...lab6, checks: [{ ...lab6.checks[0]!, id: 'part-a', weight: 14991 }, { ...lab6.checks[0]!, id: 'part-b', weight: 10009 }] } : lab,
      ),
    };
    const { e } = createEngine({
      getMocks: () => [nearMock],
      evaluateChecks: async (checks) => {
        const from = (checks[0] as Check & { from?: string }).from ?? '';
        const slot = Number(/^i(\d)-/.exec(from)?.[1] ?? 0);
        return {
          allPassed: false,
          checks: checks.map((c): CheckResult => ({ id: c.id, passed: slot <= 5 || c.id === 'part-a', weight: c.weight, message: 'x' })),
        };
      },
    });

    e.start(nearMock.id);
    await e.whenStarted();
    const res = await e.submit();
    expect(res.session?.result?.incidents.map((inc) => inc.score)).toEqual([100, 100, 100, 100, 100, 59.96, 0, 0]);
    // AC7 of docs/specs/2026-12-17-stage-b-hardening.md: rounded down, so a failing score never shows as 70%.
    expect(res.session?.result).toMatchObject({ score: 69.99, pass: false });
  });

  it('passes when score lands exactly on passPercent (70%)', async () => {
    const baseMock = mocks[0]!;
    // Weights [1,1,1,1,1,1,1,3] sum to 10; passing i1..i7 gives 7/10 = 70.00% === passPercent.
    const exactMock: LoadedMock = {
      ...baseMock,
      incidents: baseMock.incidents.map((inc, i) => ({ ...inc, weight: i === 7 ? 3 : 1 })),
    };
    const { e } = createEngine({
      getMocks: () => [exactMock],
      evaluateChecks: async (checks) => {
        const first = checks[0] as Check & { from?: string };
        const passed = !first.from?.startsWith('i8-');
        return {
          allPassed: passed,
          checks: checks.map((c) => ({ id: c.id, passed, weight: c.weight, message: passed ? 'ok' : 'fail' })),
        };
      },
    });

    e.start(exactMock.id);
    await e.whenStarted();
    const res = await e.submit();
    expect(res.session?.result).toMatchObject({
      reason: 'submit',
      score: 70,
      passPercent: 70,
      pass: true,
    });
  });

  it('keeps only the newest 100 results so the file stays readable', async () => {
    // Seed 100 results instead of 101 full exams: that loop took over 5 s under the parallel verify run.
    const { e, file } = createEngine();
    e.start(MOCK_ID);
    await e.whenStarted();
    await e.submit();
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const oldest = { ...data.results[0], startedAt: '2020-01-01T00:00:00.000Z' };
    fs.writeFileSync(file, JSON.stringify({ ...data, results: [...Array.from({ length: 99 }, () => data.results[0]), oldest] }));
    e.start(MOCK_ID);
    await e.whenStarted();
    await e.submit();
    const { results } = await e.results();
    expect(results).toHaveLength(100);
    expect(results.some((r) => r.startedAt === oldest.startedAt)).toBe(false);
  });

  it('rejects submit with 409 EXAM_NOT_ACTIVE when no exam is active', async () => {
    const { e } = createEngine();
    await expect(e.submit()).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, statusCode: 409 });
  });
});

describe('ExamEngine deadline', () => {
  it('session() past deadline locks and grades with reason time, and subsequent calls do not regrade', async () => {
    let gradeCalls = 0;
    const { e, advance } = createEngine({
      evaluateChecks: async (checks) => {
        gradeCalls++;
        return {
          allPassed: true,
          checks: checks.map((c) => ({ id: c.id, passed: true, weight: c.weight, message: 'ok' })),
        };
      },
    });

    e.start(MOCK_ID);
    await e.whenStarted();
    const startedAt = (await e.session()).session!.startedAt;
    const deadlineAt = (await e.session()).session!.deadlineAt;
    expect(Date.parse(deadlineAt) - Date.parse(startedAt)).toBe(60 * 60_000);

    advance(60 * 60_000 + 15_000);
    const expired = await e.session();
    expect(expired.session?.status).toBe('locked');
    expect(expired.session?.remainingSeconds).toBe(0);
    expect(expired.session?.result?.reason).toBe('time');
    expect(expired.session?.result?.finishedAt).toBe(deadlineAt);
    expect(gradeCalls).toBe(8);

    // Subsequent calls do not regrade
    await e.session();
    await e.results();
    await expect(e.submit()).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, statusCode: 409 });
    expect(gradeCalls).toBe(8);
  });

  it('results() past deadline locks and grades with reason time', async () => {
    const { e, advance } = createEngine({ evaluateChecks: passAllChecks() });
    e.start(MOCK_ID);
    await e.whenStarted();
    advance(65 * 60_000);

    const res = await e.results();
    expect(res.results).toHaveLength(1);
    expect(res.results[0]?.reason).toBe('time');
    expect((await e.session()).session?.status).toBe('locked');
  });

  it('submit() past deadline locks with reason time and finishedAt === deadlineAt', async () => {
    const { e, advance } = createEngine({ evaluateChecks: passAllChecks() });
    e.start(MOCK_ID);
    await e.whenStarted();
    const deadlineAt = (await e.session()).session!.deadlineAt;
    advance(60 * 60_000 + 12_000);

    const res = await e.submit();
    expect(res.session?.status).toBe('locked');
    expect(res.session?.result?.reason).toBe('time');
    expect(res.session?.result?.finishedAt).toBe(deadlineAt);
  });

  it('check() past deadline locks with reason time and throws 409 EXAM_NOT_ACTIVE', async () => {
    const { e, advance } = createEngine({ evaluateChecks: passAllChecks() });
    e.start(MOCK_ID);
    await e.whenStarted();
    advance(60 * 60_000 + 10_000);

    await expect(e.check()).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, statusCode: 409 });
    const after = await e.session();
    expect(after.session?.status).toBe('locked');
    expect(after.session?.result?.reason).toBe('time');
  });
});

describe('ExamEngine abandon', () => {
  it('clears session to null, keeps no result, and closes terminals', async () => {
    let terminalsClosed = 0;
    const { e } = createEngine({
      closeTerminals: () => {
        terminalsClosed++;
      },
    });

    e.start(MOCK_ID);
    await e.whenStarted();
    expect(terminalsClosed).toBe(1);

    const res = await e.abandon();
    expect(res.session).toBeNull();
    expect(terminalsClosed).toBe(2);
    expect((await e.results()).results).toEqual([]);
  });

  it('rejects abandon with 409 EXAM_NOT_ACTIVE when no exam is active', async () => {
    const { e } = createEngine();
    await expect(e.abandon()).rejects.toMatchObject({ code: EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, statusCode: 409 });
  });
});

describe('ExamEngine persistence and unreadable state', () => {
  it('resume() on a new engine instance keeps deadline, current incident, lastCheck, and status', async () => {
    const first = createEngine();
    first.e.start(MOCK_ID);
    await first.e.whenStarted();
    await first.e.switch('i3-missing-addr');
    await first.e.check();
    const expected = (await first.e.session()).session!;

    let t = Date.parse(expected.startedAt) + 10 * 60_000;
    const second = new ExamEngine({
      getMocks: () => mocks,
      file: first.file,
      now: () => new Date(t),
      startSandbox: async () => {},
      deleteSandbox: async () => {},
      closeTerminals: () => {},
      onSandboxTaken: () => {},
      createNodeRunner: (() => ({})) as unknown as CreateRunnerFn,
      evaluateChecks: passAllChecks(),
      logger: { error: () => {} },
    });
    second.resume();

    const resumed = await second.session();
    expect(resumed.session?.id).toBe(expected.id);
    expect(resumed.session?.deadlineAt).toBe(expected.deadlineAt);
    expect(resumed.session?.current).toBe('i3-missing-addr');
    expect(resumed.session?.status).toBe('active');
    expect(resumed.session?.remainingSeconds).toBe(50 * 60);
    expect(resumed.session?.incidents[2]?.lastCheck).toEqual(expected.incidents[2]?.lastCheck);

    // Advancing past deadline on the resumed engine still locks as 'time'
    t = Date.parse(expected.deadlineAt) + 1000;
    const expired = await second.session();
    expect(expired.session?.status).toBe('locked');
    expect(expired.session?.result?.reason).toBe('time');
  });

  it('resume() timer locks and grades automatically at deadline without calling session() first', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-16T10:00:00.000Z'));
      const first = createEngine({ now: () => new Date() });
      first.e.start(MOCK_ID);
      await first.e.whenStarted();

      const second = new ExamEngine({
        getMocks: () => mocks,
        file: first.file,
        now: () => new Date(),
        startSandbox: async () => {},
        deleteSandbox: async () => {},
        closeTerminals: () => {},
        onSandboxTaken: () => {},
        createNodeRunner: (() => ({})) as unknown as CreateRunnerFn,
        evaluateChecks: passAllChecks(),
        logger: { error: () => {} },
      });
      second.resume();

      await vi.advanceTimersByTimeAsync(60 * 60_000 + 5_000);

      const persisted = JSON.parse(fs.readFileSync(first.file, 'utf8')) as {
        session: { status: string; result: { reason: string } | null } | null;
      };
      expect(persisted.session?.status).toBe('locked');
      expect(persisted.session?.result?.reason).toBe('time');
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws 503 EXAM_STATE_UNREADABLE on corrupt file, leaves bytes unchanged, and exposes no host path', async () => {
    const { e, dir, file } = createEngine();
    const corrupt = Buffer.from('{not valid json', 'utf8');
    fs.writeFileSync(file, corrupt);

    await expect(e.session()).rejects.toMatchObject({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 });
    await expect(e.results()).rejects.toMatchObject({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 });
    expect(() => e.start(MOCK_ID)).toThrowError(
      expect.objectContaining({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 }),
    );
    expect(() => e.gateClosed()).toThrowError(
      expect.objectContaining({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 }),
    );

    try {
      await e.session();
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toContain(dir);
      expect(msg).not.toContain(os.tmpdir());
    }
    expect(fs.readFileSync(file).equals(corrupt)).toBe(true);
  });

  it('throws 503 EXAM_STATE_UNREADABLE when file has unexpected shape and leaves bytes unchanged', async () => {
    const { e, file } = createEngine();
    const badShape = Buffer.from(JSON.stringify({ version: 99, session: null, results: [] }), 'utf8');
    fs.writeFileSync(file, badShape);

    await expect(e.session()).rejects.toMatchObject({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 });
    expect(fs.readFileSync(file).equals(badShape)).toBe(true);
  });

  it('throws 503 EXAM_STATE_UNREADABLE on chmod 000 file (EACCES), leaves bytes unchanged, and exposes no host path', async () => {
    if (process.geteuid?.() === 0) return;
    const { e, dir, file } = createEngine();
    const original = Buffer.from('{"version":1,"session":null,"results":[]}', 'utf8');
    fs.writeFileSync(file, original);
    fs.chmodSync(file, 0o000);

    try {
      let caught: unknown;
      try {
        await e.session();
      } catch (err) {
        caught = err;
      }
      expect(caught).toMatchObject({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 });
      const msg = (caught as Error).message;
      expect(msg).not.toContain(dir);
      expect(msg).not.toContain(os.tmpdir());
    } finally {
      fs.chmodSync(file, 0o600);
    }
    expect(fs.readFileSync(file).equals(original)).toBe(true);
  });

  it('throws 503 EXAM_STATE_UNREADABLE when file path is a directory and leaves it unchanged', async () => {
    const { e, dir, file } = createEngine();
    fs.mkdirSync(file);

    let caught: unknown;
    try {
      await e.session();
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 });
    const msg = (caught as Error).message;
    expect(msg).not.toContain(dir);
    expect(msg).not.toContain(os.tmpdir());
    expect(fs.lstatSync(file).isDirectory()).toBe(true);
  });

  it('throws 503 EXAM_STATE_UNREADABLE when file exceeds size cap, leaves bytes unchanged, and exposes no host path', async () => {
    const { e, dir, file } = createEngine();
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1, 0x20);
    fs.writeFileSync(file, oversized);

    let caught: unknown;
    try {
      await e.session();
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: ERROR_CODES.EXAM_STATE_UNREADABLE, statusCode: 503 });
    const msg = (caught as Error).message;
    expect(msg).not.toContain(dir);
    expect(msg).not.toContain(os.tmpdir());
    expect(fs.statSync(file).size).toBe(oversized.length);
  });
});

describe('ExamEngine gateClosed', () => {
  it('is true while starting or active, and false when idle, after submit, or after abandon', async () => {
    const gate = deferred();
    const { e } = createEngine({
      startSandbox: async () => {
        await gate.promise;
      },
    });

    expect(e.gateClosed()).toBe(false);

    e.start(MOCK_ID);
    expect(e.gateClosed()).toBe(true);

    gate.resolve();
    await e.whenStarted();
    expect(e.gateClosed()).toBe(true);

    await e.submit();
    expect(e.gateClosed()).toBe(false);

    e.start(MOCK_ID);
    await e.whenStarted();
    expect(e.gateClosed()).toBe(true);

    await e.abandon();
    expect(e.gateClosed()).toBe(false);
  });
});

describe('floorScore (AC7)', () => {
  it('rounds down to two decimals after dropping float noise', () => {
    expect(floorScore(69.9955)).toBe(69.99);
    expect(floorScore(69.99999999999999)).toBe(70);
    expect(floorScore(0.29)).toBe(0.29);
    expect(floorScore(200 / 3)).toBe(66.66);
    expect(floorScore(100)).toBe(100);
    expect(floorScore(0)).toBe(0);
  });
});

describe('reachesThreshold', () => {
  it('ignores float noise but not a real shortfall', () => {
    expect(reachesThreshold(69.99999999999999, 70)).toBe(true);
    expect(reachesThreshold(69.9955, 70)).toBe(false);
    expect(reachesThreshold(70, 70)).toBe(true);
  });
});
