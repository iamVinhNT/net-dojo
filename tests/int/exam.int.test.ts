import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findRepoRoot } from '../../apps/api/src/config/paths.js';
import { deleteSandbox, runSteps, startSandbox } from '../../apps/api/src/env/sandbox.js';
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
    engine.switch(second!.id);
    expect((await engine.check()).lab).toBe(second!.id);
    engine.switch(first!.id);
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

    await deleteSandbox(targets);
    await assertHostSnapshotUnchanged(hostBefore, async () =>
      takeHostSnapshot(await getTestBridgeNames(targets.networkName), hostBaseline),
    );
  }, 300_000);
});
