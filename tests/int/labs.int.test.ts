import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { findRepoRoot } from '../../apps/api/src/config/paths.js';
import { deleteSandbox, runSteps, startSandbox } from '../../apps/api/src/env/sandbox.js';
import { loadAllLabs, type LoadedLab } from '../../apps/api/src/labs/loader/index.js';
import { LabRuntime, clearSandboxLock } from '../../apps/api/src/labs/runtime/index.js';
import { ProgressStore } from '../../apps/api/src/progress/index.js';
import { sandboxImage, skipDocker } from './helpers/sandbox.js';

function resolveHarnessModule(): number | undefined {
  const raw = process.env.NET_DOJO_HARNESS_MODULE;
  if (raw === undefined) return undefined;
  if (!/^(0|[1-9]|1[0-2])$/.test(raw)) {
    throw new Error(`Invalid NET_DOJO_HARNESS_MODULE="${raw}": expected an integer 0-12`);
  }
  return Number(raw);
}

function collectHarnessLabs(): LoadedLab[] {
  const root = findRepoRoot();
  const labsDir = path.join(root, 'labs');
  const fixturesDir = path.join(root, 'apps/api/test/fixtures/labs');
  const labs: LoadedLab[] = [];
  if (fs.existsSync(labsDir)) {
    labs.push(...loadAllLabs(labsDir));
  }
  if (fs.existsSync(fixturesDir)) {
    labs.push(...loadAllLabs(fixturesDir));
  }
  const filterModule = resolveHarnessModule();
  if (filterModule === undefined) {
    return labs;
  }
  const filtered = labs.filter((lab) => lab.module === filterModule);
  if (filtered.length === 0) {
    throw new Error(`NET_DOJO_HARNESS_MODULE=${filterModule} matched 0 labs`);
  }
  return filtered;
}

function resolveWaitMs(): number {
  const raw = process.env.NET_DOJO_HARNESS_WAIT_MS;
  if (raw !== undefined) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 30_000;
}

const HARNESS_LABS = collectHarnessLabs();

describe.skipIf(skipDocker)('labs integration harness (AC3, AC12)', () => {
  const cleanupTargets: Array<{ containerName: string; networkName: string }> = [];
  const cleanupDirs: string[] = [];

  async function cleanupAll(): Promise<void> {
    clearSandboxLock();
    while (cleanupTargets.length > 0) {
      const t = cleanupTargets.pop()!;
      await deleteSandbox(t).catch(() => {});
    }
    while (cleanupDirs.length > 0) {
      const dir = cleanupDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  afterEach(cleanupAll);
  afterAll(cleanupAll);

  it('discovers at least the fixture lab', () => {
    expect(HARNESS_LABS.length).toBeGreaterThanOrEqual(1);
  });

  for (const lab of HARNESS_LABS) {
    it(
      `runs lifecycle for ${lab.id} (kind=${lab.kind}): Start -> Check fail -> wait -> Check fail -> Solution -> Check pass -> Reset -> Check fail`,
      async () => {
        const hex = randomBytes(3).toString('hex');
        const targets = {
          containerName: `net-dojo-test-lab-${hex}`,
          networkName: `net-dojo-test-net-${hex}`,
          imageTag: sandboxImage(),
        };
        cleanupTargets.push(targets);

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-harness-'));
        cleanupDirs.push(tmpDir);

        const runtime = new LabRuntime({
          getLabs: () => [lab],
          progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
          sandbox: {
            containerName: targets.containerName,
            startSandbox: (l) => startSandbox(l, targets),
          },
        });

        const startBegin = performance.now();
        const startRes = await runtime.startLab(lab.id);
        const startMs = Math.round(performance.now() - startBegin);
        console.log(`[harness] ${lab.id} startLab: ${startMs} ms`);
        expect(startRes.attempt.started).toBe(true);
        if (lab.env === 'sandbox') {
          expect(startMs).toBeLessThan(10_000);
        }

        // Initial check must fail (for kind: incident, proves the fault reproduces at start)
        const initialCheck = await runtime.checkLab(lab.id);
        expect(initialCheck.allPassed).toBe(false);
        expect(initialCheck.checks.some((c) => c.error)).toBe(false);

        const waitMs = resolveWaitMs();
        if (waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }

        const afterWaitCheck = await runtime.checkLab(lab.id);
        expect(afterWaitCheck.allPassed).toBe(false);
        expect(afterWaitCheck.checks.some((c) => c.error)).toBe(false);

        // Apply reference solution via runSteps
        await runSteps(targets.containerName, lab.solution.steps, { sysAdmin: lab.learner.sysAdmin });

        const solvedCheck = await runtime.checkLab(lab.id);
        expect(solvedCheck.allPassed).toBe(true);
        expect(solvedCheck.checks.every((c) => c.passed && !c.error)).toBe(true);

        // Reset rebuilds start state and check fails again
        const resetRes = await runtime.resetLab(lab.id);
        expect(resetRes.attempt.started).toBe(true);
        expect(resetRes.attempt.passed).toBe(false);

        const afterResetCheck = await runtime.checkLab(lab.id);
        expect(afterResetCheck.allPassed).toBe(false);
        expect(afterResetCheck.checks.some((c) => c.error)).toBe(false);
      },
      120_000,
    );
  }
});
