import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findRepoRoot } from '../../apps/api/src/config/paths.js';
import { deleteSandbox, runSteps, sandboxState, startSandbox } from '../../apps/api/src/env/sandbox.js';
import { ExamEngine } from '../../apps/api/src/exam/index.js';
import { validateLabs } from '../../apps/api/src/labs/loader/index.js';
import { clearSandboxLock } from '../../apps/api/src/labs/runtime/index.js';
import {
  assertHostSnapshotUnchanged,
  collectHostBaseline,
  getTestBridgeNames,
  takeHostSnapshot,
} from './helpers/host-snapshot.js';
import { sandboxImage, skipDocker } from './helpers/sandbox.js';

// Task 7b of docs/plans/2026-12-16-phase4-stage-b.md: the exam engine on a real sandbox with the
// fixture mock. AC20: switching incidents keeps the work done on another one. Also measures Start.

const mock = validateLabs(path.join(findRepoRoot(), 'apps/api/test/fixtures/mocks')).mocks[0]!;

describe.skipIf(skipDocker)('exam engine on a real sandbox (AC20, AC21)', () => {
  const hex = randomBytes(3).toString('hex');
  const targets = {
    containerName: `net-dojo-test-exam-${hex}`,
    networkName: `net-dojo-test-examnet-${hex}`,
    imageTag: skipDocker ? '' : sandboxImage(),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-exam-int-'));

  afterAll(async () => {
    clearSandboxLock();
    await deleteSandbox(targets).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('starts 8 incidents, keeps incident 1 solved across switches, and grades on submit', async () => {
    const engine = new ExamEngine({
      getMocks: () => [mock],
      file: path.join(dir, 'exam-session.json'),
      containerName: targets.containerName,
      startSandbox: (labs, onLabReady) => startSandbox(labs, targets, onLabReady),
      deleteSandbox: () => deleteSandbox(targets),
      closeTerminals: () => {},
      onSandboxTaken: () => {},
    });

    const hostBaseline = await collectHostBaseline();
    const hostBefore = await takeHostSnapshot(await getTestBridgeNames(null), hostBaseline);

    const begin = performance.now();
    expect(engine.start(mock.id).starting?.total).toBe(8);
    await engine.whenStarted();
    const startMs = Math.round(performance.now() - begin);
    console.log(`[exam] start of ${mock.labs.length} incidents: ${startMs} ms`);
    const started = await engine.session();
    expect(started.starting).toBeNull();
    expect(started.session?.status).toBe('active');
    expect(started.session?.remainingSeconds).toBeGreaterThan(59 * 60);

    const [first, second] = mock.labs;
    expect((await engine.check()).checks.every((c) => c.passed)).toBe(false);

    await runSteps(targets.containerName, first!.solution.steps);
    await engine.switch(second!.id);
    expect((await engine.check()).lab).toBe(second!.id);
    await engine.switch(first!.id);
    const again = await engine.check();
    expect(again.lab).toBe(first!.id);
    expect(again.checks.every((c) => c.passed && !c.error)).toBe(true);

    const done = await engine.submit();
    const result = done.session?.result;
    expect(done.session?.status).toBe('locked');
    expect(result?.reason).toBe('submit');
    expect(result?.incidents.find((i) => i.lab === first!.id)?.score).toBe(100);
    expect(result?.incidents.find((i) => i.lab === second!.id)?.passed).toBe(false);
    expect(result?.pass).toBe(false);
    // AC5 of docs/specs/2026-12-17-stage-b-hardening.md: the exam sandbox goes once the exam is over.
    expect((await sandboxState({ containerName: targets.containerName })).state).toBe('absent');

    await deleteSandbox(targets);
    await assertHostSnapshotUnchanged(hostBefore, async () =>
      takeHostSnapshot(await getTestBridgeNames(targets.networkName), hostBaseline),
    );
  }, 300_000);

  it('runs net-mock-1 end-to-end: fails non-atStart checks at start, reaches 100% after all 8 solutions', async () => {
    const loadedLabs = validateLabs(path.join(findRepoRoot(), 'labs'));
    expect(loadedLabs.problems).toEqual([]);
    const netMock1 = loadedLabs.mocks.find((m) => m.id === 'net-mock-1');
    expect(netMock1).toBeDefined();
    if (!netMock1) return;

    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-exam-mock1-'));
    const targets2 = {
      containerName: `net-dojo-test-mock1-${hex}`,
      networkName: `net-dojo-test-mock1net-${hex}`,
      imageTag: skipDocker ? '' : sandboxImage(),
    };
    const engine = new ExamEngine({
      getMocks: () => [netMock1],
      file: path.join(dir2, 'exam-session.json'),
      containerName: targets2.containerName,
      startSandbox: (labs, onLabReady) => startSandbox(labs, targets2, onLabReady),
      deleteSandbox: () => deleteSandbox(targets2),
      closeTerminals: () => {},
      onSandboxTaken: () => {},
    });
    try {
      const hostBaseline = await collectHostBaseline();
      const hostBefore = await takeHostSnapshot(await getTestBridgeNames(null), hostBaseline);

      const begin = performance.now();
      expect(engine.start(netMock1.id).starting?.total).toBe(8);
      await engine.whenStarted();
      const startMs = Math.round(performance.now() - begin);
      console.log(`[exam] start of ${netMock1.id} (${netMock1.labs.length} incidents): ${startMs} ms`);
      expect(startMs).toBeLessThan(60_000);
      const started = await engine.session();
      expect(started.starting).toBeNull();
      expect(started.session?.status).toBe('active');

      for (const loaded of netMock1.labs) {
        await engine.switch(loaded.id);
        const res = await engine.check();
        expect(res.lab).toBe(loaded.id);
        for (const checkDef of loaded.checks) {
          const got = res.checks.find((c) => c.id === checkDef.id);
          expect(got, `${loaded.id}:${checkDef.id} missing`).toBeDefined();
          expect(got?.error, `${loaded.id}:${checkDef.id} error`).toBeUndefined();
          const expectedAtStart = checkDef.atStart === 'pass';
          expect(got?.passed, `${loaded.id}:${checkDef.id} atStart=${expectedAtStart}`).toBe(expectedAtStart);
        }
      }

      for (const loaded of netMock1.labs) {
        await engine.switch(loaded.id);
        await runSteps(targets2.containerName, loaded.solution.steps);
      }

      const done = await engine.submit();
      const result = done.session?.result;
      expect(done.session?.status).toBe('locked');
      expect(result?.reason).toBe('submit');
      const failedSummary = JSON.stringify(
        result?.incidents.map((inc) => ({ lab: inc.lab, failed: inc.checks.filter((c) => !c.passed) })),
      );
      expect(result?.pass, failedSummary).toBe(true);
      expect(result?.score, failedSummary).toBe(100);
      for (const loaded of netMock1.labs) {
        const inc = result?.incidents.find((i) => i.lab === loaded.id);
        const incFailed = JSON.stringify(inc?.checks.filter((c) => !c.passed));
        expect(inc?.score, `${loaded.id} score: ${incFailed}`).toBe(100);
        expect(inc?.passed, `${loaded.id} passed: ${incFailed}`).toBe(true);
      }

      await deleteSandbox(targets2);
      await assertHostSnapshotUnchanged(hostBefore, async () =>
        takeHostSnapshot(await getTestBridgeNames(targets2.networkName), hostBaseline),
      );
    } finally {
      await engine.whenStarted().catch(() => {});
      await engine.abandon().catch(() => {});
      await deleteSandbox(targets2).catch(() => {});
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  }, 300_000);
});
