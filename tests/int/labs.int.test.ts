import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LabCheckResponse } from '@net-dojo/shared';
import { findRepoRoot } from '../../apps/api/src/config/paths.js';
import { deleteDind, dindState, ensureDind, resetDindWorkload, type DindNames } from '../../apps/api/src/env/dind.js';
import { installEnvoyGateway } from '../../apps/api/src/env/gateway.js';
import { clusterState, makeCreateClusterRunner, makeDeleteClusterRunner } from '../../apps/api/src/env/k8s.js';
import { deleteSandbox, runSteps, startSandbox } from '../../apps/api/src/env/sandbox.js';
import { buildWorkstationImage, deleteWorkstation, ensureWorkstation, workstationState } from '../../apps/api/src/env/workstation.js';
import { loadAllLabs, validateLabs, type LoadedLab } from '../../apps/api/src/labs/loader/index.js';
import { LabRuntime, clearSandboxLock, runDindSteps, runWorkstationSteps } from '../../apps/api/src/labs/runtime/index.js';
import { ProgressStore } from '../../apps/api/src/progress/index.js';
import {
  assertHostSnapshotUnchanged,
  collectHostBaseline,
  getTestBridgeNames,
  takeHostSnapshot,
} from './helpers/host-snapshot.js';
import { run, sandboxImage, skipDocker, testName } from './helpers/sandbox.js';

/** A module number 0-12, or `mock` for exam incidents (labs/mock/ and the fixture mock). */
function resolveHarnessModule(): number | 'mock' | undefined {
  const raw = process.env.NET_DOJO_HARNESS_MODULE;
  if (raw === undefined) return undefined;
  if (raw === 'mock') return raw;
  if (!/^(0|[1-9]|1[0-2])$/.test(raw)) {
    throw new Error(`Invalid NET_DOJO_HARNESS_MODULE="${raw}": expected an integer 0-12 or mock`);
  }
  return Number(raw);
}

/** Exam incidents of every mock under `root`; loadAllLabs would throw on any problem first. */
function mockIncidents(root: string): LoadedLab[] {
  loadAllLabs(root);
  return validateLabs(root).mocks.flatMap((m) => m.labs);
}

function collectHarnessLabs(): LoadedLab[] {
  const root = findRepoRoot();
  const labsDir = path.join(root, 'labs');
  const fixturesDir = path.join(root, 'apps/api/test/fixtures/labs');
  const filterModule = resolveHarnessModule();
  const incidents = fs.existsSync(labsDir) ? mockIncidents(labsDir) : [];
  if (filterModule === 'mock') {
    // The fixture mock runs only here: its 8 incidents would add minutes to every full run.
    const all = [...incidents, ...mockIncidents(path.join(root, 'apps/api/test/fixtures/mocks'))];
    if (all.length === 0) throw new Error('NET_DOJO_HARNESS_MODULE=mock matched 0 incidents');
    return all;
  }
  const labs: LoadedLab[] = [...incidents];
  if (fs.existsSync(labsDir)) {
    labs.push(...loadAllLabs(labsDir));
  }
  if (fs.existsSync(fixturesDir)) {
    labs.push(...loadAllLabs(fixturesDir));
  }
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

function assertStartChecks(lab: LoadedLab, result: LabCheckResponse): void {
  const errored = result.checks.filter((c) => c.error);
  expect(
    errored,
    `Check error(s) in ${lab.id}: ${errored.map((c) => `${c.id}: error=${c.error} message=${c.message}`).join('; ')}`,
  ).toEqual([]);
  for (const check of lab.checks) {
    const got = result.checks.find((c) => c.id === check.id);
    expect(got, `Missing result for check "${check.id}" in ${lab.id}`).toBeDefined();
    const expectedPass = check.atStart === 'pass';
    expect(
      got!.passed,
      `Check "${check.id}" in ${lab.id}: expected passed=${String(expectedPass)} at Start (atStart=${String(check.atStart)}), message=${got!.message}`,
    ).toBe(expectedPass);
  }
}

const HARNESS_LABS = collectHarnessLabs();

describe.skipIf(skipDocker)('labs integration harness (AC3, AC12)', () => {
  const cleanupTargets: Array<{ containerName: string; networkName: string }> = [];
  const cleanupDirs: string[] = [];
  let sharedDindNames: DindNames | undefined;
  interface SharedK8s {
    clusterName: string;
    networkName: string;
    workstationContainer: string;
    dataDir: string;
    kubeconfigPath: string;
  }
  let sharedK8s: SharedK8s | undefined;
  let sharedK8sPromise: Promise<SharedK8s> | undefined;
  let sharedK8sAbort: AbortController | undefined;

  function ensureSharedK8s(): Promise<SharedK8s> {
    if (sharedK8sPromise) return sharedK8sPromise;
    sharedK8sAbort = new AbortController();
    const signal = sharedK8sAbort.signal;
    sharedK8sPromise = (async () => {
      const clusterName = `net-dojo-test-k8s-${randomBytes(3).toString('hex')}`;
      const networkName = testName('harness-k8s-net');
      const workstationContainer = testName('harness-ws');
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-harness-k8s-'));
      const kubeconfigPath = path.join(dataDir, 'kubeconfig');
      sharedK8s = { clusterName, networkName, workstationContainer, dataDir, kubeconfigPath };

      const ctx = {
        jobId: 'harness-k8s-create',
        signal,
        emit: () => {},
        emitStatus: () => {},
        emitLine: () => {},
      };
      const createRunner = makeCreateClusterRunner({
        clusterName,
        networkName,
        kubeconfigPath,
        dataDir,
      });
      await createRunner(ctx);
      await buildWorkstationImage({ dataDir });
      await ensureWorkstation({
        container: workstationContainer,
        network: networkName,
        kubeconfigPath,
        baseDataDir: dataDir,
      });
      await installEnvoyGateway({
        container: workstationContainer,
        signal: ctx.signal,
      });
      return sharedK8s;
    })();
    return sharedK8sPromise;
  }

  function getSharedDindNames(): DindNames {
    if (!sharedDindNames) {
      sharedDindNames = {
        container: testName('harness-dind-c'),
        network: testName('harness-dind-n'),
        volume: testName('harness-dind-v'),
      };
    }
    return sharedDindNames;
  }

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

  beforeAll(async () => {
    if (HARNESS_LABS.some((lab) => lab.env === 'k8s')) {
      await ensureSharedK8s();
    }
  }, 600_000);

  afterEach(cleanupAll);
  afterAll(async () => {
    await cleanupAll();
    if (sharedDindNames) {
      await deleteDind(sharedDindNames).catch(() => {});
      sharedDindNames = undefined;
    }
    if (sharedK8sAbort) {
      sharedK8sAbort.abort();
      sharedK8sAbort = undefined;
    }
    if (sharedK8sPromise) {
      await sharedK8sPromise.catch(() => {});
      sharedK8sPromise = undefined;
    }
    if (sharedK8s) {
      const k8s = sharedK8s;
      sharedK8s = undefined;
      await deleteWorkstation(k8s.workstationContainer).catch(() => {});
      await makeDeleteClusterRunner({
        clusterName: k8s.clusterName,
        networkName: k8s.networkName,
        kubeconfigPath: k8s.kubeconfigPath,
        dataDir: k8s.dataDir,
      })({
        jobId: 'harness-k8s-cleanup',
        signal: new AbortController().signal,
        emit: () => {},
        emitStatus: () => {},
        emitLine: () => {},
      }).catch(() => {});
      fs.rmSync(k8s.dataDir, { recursive: true, force: true });
    }
  }, 180_000);

  it('discovers at least the fixture lab', () => {
    expect(HARNESS_LABS.length).toBeGreaterThanOrEqual(1);
  });

  it('rejects a lab whose check passes at Start without atStart: pass (AC10)', async () => {
    const invalidDir = path.join(findRepoRoot(), 'apps/api/test/fixtures/harness-invalid');
    const [badLab] = loadAllLabs(invalidDir);
    expect(badLab).toBeDefined();

    const hex = randomBytes(3).toString('hex');
    const targets = {
      containerName: `net-dojo-test-badlab-${hex}`,
      networkName: `net-dojo-test-badnet-${hex}`,
      imageTag: sandboxImage(),
    };
    cleanupTargets.push(targets);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-harness-bad-'));
    cleanupDirs.push(tmpDir);

    const runtime = new LabRuntime({
      getLabs: () => [badLab!],
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      sandbox: {
        containerName: targets.containerName,
        startSandbox: (l) => startSandbox(l, targets),
      },
    });

    await runtime.startLab(badLab!.id);
    const initialCheck = await runtime.checkLab(badLab!.id);
    expect(() => assertStartChecks(badLab!, initialCheck)).toThrow(/expected passed=false at Start/);
  }, 60_000);

  const corednsLab = HARNESS_LABS.find((l) => l.id === 'coredns-ndots-incident');
  if (corednsLab) {
    it('matches the default Corefile of a fresh test cluster before any lab starts (AC18)', async () => {
      const k8s = await ensureSharedK8s();
      const firstStep = corednsLab.setup.steps[0];
      const setupScript = firstStep && 'argv' in firstStep ? (firstStep.argv[2] ?? '') : '';
      const m = setupScript.match(/<<'COREFILE'\n([\s\S]*?)\nCOREFILE/);
      expect(m, 'coredns-ndots-incident setup missing COREFILE heredoc').not.toBeNull();
      const expectedCorefile = `${m![1]}\n`;

      const res = await run('docker', [
        'exec',
        '--user',
        '1000:1000',
        k8s.workstationContainer,
        '/usr/local/bin/kubectl',
        '--kubeconfig',
        '/etc/net-dojo/kubeconfig',
        '-n',
        'kube-system',
        'get',
        'configmap',
        'coredns',
        '-o',
        'jsonpath={.data.Corefile}',
      ]);
      expect(res.code, res.stderr).toBe(0);
      expect(res.stdout).toBe(expectedCorefile);
    }, 300_000);
  }

  for (const lab of HARNESS_LABS) {
    if (lab.env === 'k8s') {
      it(
        `runs lifecycle for ${lab.id} (kind=${lab.kind}): Start -> Check fail -> wait -> Check fail -> Solution -> Check pass -> Reset -> Check fail`,
        async () => {
          const k8s = await ensureSharedK8s();
          const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-harness-k8s-run-'));
          cleanupDirs.push(tmpDir);

          const runtime = new LabRuntime({
            getLabs: () => [lab],
            progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
            k8s: {
              clusterName: k8s.clusterName,
              networkName: k8s.networkName,
              workstationContainer: k8s.workstationContainer,
              clusterState: () =>
                clusterState({
                  clusterName: k8s.clusterName,
                  networkName: k8s.networkName,
                  kubeconfigPath: k8s.kubeconfigPath,
                  dataDir: k8s.dataDir,
                }),
              workstationState: () => workstationState(k8s.workstationContainer),
            },
          });

          const startBegin = performance.now();
          const startRes = await runtime.startLab(lab.id);
          const startMs = Math.round(performance.now() - startBegin);
          console.log(`[harness] ${lab.id} startLab: ${startMs} ms`);
          expect(startRes.attempt.started).toBe(true);

          const initialCheck = await runtime.checkLab(lab.id);
          assertStartChecks(lab, initialCheck);

          const waitMs = resolveWaitMs();
          if (waitMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, waitMs));
          }

          const afterWaitCheck = await runtime.checkLab(lab.id);
          assertStartChecks(lab, afterWaitCheck);

          await runWorkstationSteps(k8s.workstationContainer, lab.solution.steps);

          const solvedCheck = await runtime.checkLab(lab.id);
          expect(solvedCheck.allPassed).toBe(true);
          expect(solvedCheck.checks.every((c) => c.passed && !c.error)).toBe(true);

          // AC9: prove no pod pulled an image from the network during Start or Solution.
          const eventsRes = await run('docker', [
            'exec',
            '--user',
            '1000:1000',
            k8s.workstationContainer,
            '/usr/local/bin/kubectl',
            '--kubeconfig',
            '/etc/net-dojo/kubeconfig',
            'get',
            'events',
            '-A',
          ]);
          expect(eventsRes.code, eventsRes.stderr).toBe(0);
          expect(eventsRes.stdout, `${lab.id} events`).not.toContain('Pulling image');

          const resetRes = await runtime.resetLab(lab.id);
          expect(resetRes.attempt.started).toBe(true);
          expect(resetRes.attempt.passed).toBe(false);

          const afterResetCheck = await runtime.checkLab(lab.id);
          assertStartChecks(lab, afterResetCheck);

          if (lab.id === 'coredns-ndots-incident') {
            // AC18: mutate Corefile with a rewrite rule, verify no-shortcuts fails, then Reset restores it.
            const firstStep = lab.setup.steps[0];
            const setupScript = firstStep && 'argv' in firstStep ? (firstStep.argv[2] ?? '') : '';
            const m = setupScript.match(/<<'COREFILE'\n([\s\S]*?)\nCOREFILE/);
            expect(m, 'coredns-ndots-incident setup missing COREFILE heredoc').not.toBeNull();
            const expectedCorefile = `${m![1]}\n`;

            const readCorefile = async () => {
              const res = await run('docker', [
                'exec',
                '--user',
                '1000:1000',
                k8s.workstationContainer,
                '/usr/local/bin/kubectl',
                '--kubeconfig',
                '/etc/net-dojo/kubeconfig',
                '-n',
                'kube-system',
                'get',
                'configmap',
                'coredns',
                '-o',
                'jsonpath={.data.Corefile}',
              ]);
              expect(res.code, res.stderr).toBe(0);
              return res.stdout;
            };

            const patchCorefile = async (corefile: string) => {
              const res = await run('docker', [
                'exec',
                '--user',
                '1000:1000',
                k8s.workstationContainer,
                '/usr/local/bin/kubectl',
                '--kubeconfig',
                '/etc/net-dojo/kubeconfig',
                '-n',
                'kube-system',
                'patch',
                'configmap',
                'coredns',
                '--type=merge',
                '-p',
                JSON.stringify({ data: { Corefile: corefile } }),
              ]);
              expect(res.code, res.stderr).toBe(0);
            };

            const mutatedCorefile = expectedCorefile.replace(
              '    errors\n',
              '    errors\n    rewrite name exact api-svc api-svc.lab-dns-inc.svc.cluster.local\n',
            );
            expect(mutatedCorefile).not.toBe(expectedCorefile);

            try {
              await patchCorefile(mutatedCorefile);

              const tamperedCheck = await runtime.checkLab(lab.id);
              const noShortcuts = tamperedCheck.checks.find((c) => c.id === 'no-shortcuts');
              expect(noShortcuts?.passed, 'no-shortcuts must fail after Corefile rewrite edit').toBe(false);

              const resetAfterTamper = await runtime.resetLab(lab.id);
              expect(resetAfterTamper.attempt.started).toBe(true);
              expect(resetAfterTamper.attempt.passed).toBe(false);
              expect(await readCorefile()).toBe(expectedCorefile);

              const restoredCheck = await runtime.checkLab(lab.id);
              assertStartChecks(lab, restoredCheck);
            } finally {
              // Restore default Corefile even if an assertion fails mid-test so later labs stay clean.
              await patchCorefile(expectedCorefile).catch(() => {});
            }
          }
        },
        600_000,
      );
      continue;
    }

    if (lab.env === 'dind') {
      it(
        `runs lifecycle for ${lab.id} (kind=${lab.kind}): Start -> Check fail -> wait -> Check fail -> Solution -> Check pass -> Reset -> Check fail`,
        async () => {
          const dindNames = getSharedDindNames();
          const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-harness-dind-'));
          cleanupDirs.push(tmpDir);

          const runtime = new LabRuntime({
            getLabs: () => [lab],
            progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
            dind: {
              names: dindNames,
              ensureDind,
              resetDindWorkload,
              dindState,
            },
          });

          const hostBaseline = await collectHostBaseline();
          const hostBefore = await takeHostSnapshot(await getTestBridgeNames(null), hostBaseline);

          const startBegin = performance.now();
          const startRes = await runtime.startLab(lab.id);
          const startMs = Math.round(performance.now() - startBegin);
          console.log(`[harness] ${lab.id} startLab: ${startMs} ms`);
          expect(startRes.attempt.started).toBe(true);

          const initialCheck = await runtime.checkLab(lab.id);
          assertStartChecks(lab, initialCheck);

          const waitMs = resolveWaitMs();
          if (waitMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, waitMs));
          }

          const afterWaitCheck = await runtime.checkLab(lab.id);
          assertStartChecks(lab, afterWaitCheck);

          await runDindSteps(dindNames.container, lab.solution.steps);

          const solvedCheck = await runtime.checkLab(lab.id);
          expect(solvedCheck.allPassed).toBe(true);
          expect(solvedCheck.checks.every((c) => c.passed && !c.error)).toBe(true);

          const resetRes = await runtime.resetLab(lab.id);
          expect(resetRes.attempt.started).toBe(true);
          expect(resetRes.attempt.passed).toBe(false);

          const afterResetCheck = await runtime.checkLab(lab.id);
          assertStartChecks(lab, afterResetCheck);

          await assertHostSnapshotUnchanged(hostBefore, async () =>
            takeHostSnapshot(await getTestBridgeNames(dindNames.network), hostBaseline),
          );
        },
        180_000,
      );
      continue;
    }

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

        const hostBaseline = await collectHostBaseline();
        const hostBefore = await takeHostSnapshot(await getTestBridgeNames(null), hostBaseline);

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
        assertStartChecks(lab, initialCheck);

        const waitMs = resolveWaitMs();
        if (waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }

        const afterWaitCheck = await runtime.checkLab(lab.id);
        assertStartChecks(lab, afterWaitCheck);

        // Apply reference solution via runSteps
        await runSteps(targets.containerName, lab.solution.steps);

        const solvedCheck = await runtime.checkLab(lab.id);
        expect(solvedCheck.allPassed).toBe(true);
        expect(solvedCheck.checks.every((c) => c.passed && !c.error)).toBe(true);

        // Reset rebuilds start state and check fails again
        const resetRes = await runtime.resetLab(lab.id);
        expect(resetRes.attempt.started).toBe(true);
        expect(resetRes.attempt.passed).toBe(false);

        const afterResetCheck = await runtime.checkLab(lab.id);
        assertStartChecks(lab, afterResetCheck);

        await assertHostSnapshotUnchanged(hostBefore, async () =>
          takeHostSnapshot(await getTestBridgeNames(targets.networkName), hostBaseline),
        );
      },
      120_000,
    );
  }
});
