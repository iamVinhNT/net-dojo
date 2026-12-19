import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { ProcessError, resetDockerRunner, setDockerRunner } from '../src/docker/index.js';
import { reloadLabs } from '../src/labs/loader/index.js';
import { resetJobManager, startJob } from '../src/jobs/index.js';
import {
  DEFAULT_K8S_STEP_TIMEOUT_MS,
  LabRuntime,
  MAX_STEP_TIMEOUT_MS,
  resetK8sNamespaces,
  resolveStepTimeoutMs,
  runWorkstationSteps,
} from '../src/labs/runtime/index.js';
import { ProgressStore } from '../src/progress/index.js';
import type { RunResult } from '../src/tools/exec.js';

const FIXTURES_DIR = path.join(findRepoRoot(), 'tests/fixtures/labs');

describe('LabRuntime k8s Start / Reset / Check', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-runtime-k8s-'));
  });

  afterEach(() => {
    resetJobManager();
    resetDockerRunner();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Start fails with JOB_RUNNING (409) when a k8s create or delete job is running without closing terminals', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const job = startJob('k8s:create', 'Create cluster', () => gate, { env: 'k8s' });
    let closedTerminals = false;

    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      onBeforeSandboxRecreate: () => {
        closedTerminals = true;
      },
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T00:00:00Z' }),
        workstationState: async () => 'running',
      },
    });

    try {
      await expect(runtime.startLab('fixture-k8s')).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.JOB_RUNNING,
      });
      expect(closedTerminals).toBe(false);
    } finally {
      release();
      await job.promise;
    }
  });

  it('uses DEFAULT_K8S_STEP_TIMEOUT_MS (>= 90s) wrapped in /usr/bin/timeout -k 5 and caps timeoutSec at MAX_STEP_TIMEOUT_MS', async () => {
    const recorded: Array<{ args: string[]; timeoutMs?: number }> = [];
    setDockerRunner(async (_cmd, fullArgs, opts): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      recorded.push({ args, timeoutMs: opts?.timeoutMs });
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    expect(DEFAULT_K8S_STEP_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
    await runWorkstationSteps('net-dojo-workstation', [
      { node: 'workstation', argv: ['/usr/local/bin/kubectl', 'wait', '--timeout=90s'] },
      { node: 'workstation', argv: ['/usr/local/bin/kubectl', 'get', 'pods'], timeoutSec: 180 },
    ]);

    expect(recorded).toEqual([
      {
        args: [
          'exec',
          '--user',
          '1000:1000',
          'net-dojo-workstation',
          '/usr/bin/timeout',
          '-k',
          '5',
          '120',
          '/usr/local/bin/kubectl',
          'wait',
          '--timeout=90s',
        ],
        timeoutMs: DEFAULT_K8S_STEP_TIMEOUT_MS + 10_000,
      },
      {
        args: [
          'exec',
          '--user',
          '1000:1000',
          'net-dojo-workstation',
          '/usr/bin/timeout',
          '-k',
          '5',
          '180',
          '/usr/local/bin/kubectl',
          'get',
          'pods',
        ],
        timeoutMs: 180_000 + 10_000,
      },
    ]);
    expect(
      resolveStepTimeoutMs(
        { node: 'workstation', argv: ['/bin/true'], timeoutSec: 9999 },
        DEFAULT_K8S_STEP_TIMEOUT_MS,
      ),
    ).toBe(MAX_STEP_TIMEOUT_MS);
  });

  it('retries step without wrapper only when /usr/bin/timeout itself is missing, never on step exit 127, and maps 124/137 clearly', async () => {
    const calls: string[][] = [];
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      calls.push(args);
      if (args.includes('/usr/bin/timeout')) {
        throw new ProcessError(
          'not found',
          127,
          '',
          'OCI runtime exec failed: exec failed: unable to start container process: exec: "/usr/bin/timeout": executable file not found in $PATH',
        );
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    await runWorkstationSteps('net-dojo-workstation', [
      { node: 'workstation', argv: ['/usr/local/bin/kubectl', 'get', 'pods'] },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual([
      'exec',
      '--user',
      '1000:1000',
      'net-dojo-workstation',
      '/usr/local/bin/kubectl',
      'get',
      'pods',
    ]);

    // Step exiting 127 on its own (e.g. missing command inside shell) must NOT be retried
    const singleRunCalls: string[][] = [];
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      singleRunCalls.push(args);
      throw new ProcessError('command not found', 127, '', 'sh: 1: nosuchcmd: not found');
    });
    await expect(
      runWorkstationSteps('net-dojo-workstation', [
        { node: 'workstation', argv: ['/bin/sh', '-c', 'echo a >> f; nosuchcmd'] },
      ]),
    ).rejects.toThrow('command not found');
    expect(singleRunCalls).toHaveLength(1);

    setDockerRunner(async () => {
      throw new ProcessError('timed out', 124, '', '');
    });
    await expect(
      runWorkstationSteps('net-dojo-workstation', [
        { node: 'workstation', argv: ['/usr/local/bin/kubectl', 'wait'], timeoutSec: 15 },
      ]),
    ).rejects.toThrow('step timed out after 15 s');

    setDockerRunner(async () => {
      throw new ProcessError('killed', 137, '', '');
    });
    await expect(
      runWorkstationSteps('net-dojo-workstation', [
        { node: 'workstation', argv: ['/usr/local/bin/kubectl', 'wait'], timeoutSec: 15 },
      ]),
    ).rejects.toThrow('step was killed (timeout or out of memory, exit 137)');
  });

  it('startK8sLab re-checks for a running k8s job after setup completes and fails with JOB_RUNNING', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let lateJob: ReturnType<typeof startJob> | undefined;

    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T00:00:00Z' }),
        workstationState: async () => 'running',
        resetNamespaces: async () => {},
        runWorkstationSteps: async () => {
          lateJob = startJob('k8s:delete', 'Delete cluster', () => gate, { env: 'k8s' });
        },
      },
    });

    try {
      await expect(runtime.startLab('fixture-k8s')).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.JOB_RUNNING,
      });
    } finally {
      release();
      await lateJob?.promise;
    }
  });

  it('Start fails with ENV_NOT_READY (409) when cluster or workstation is not running', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'absent', imageTag: null, startedAt: null }),
        workstationState: async () => 'absent',
      },
    });

    await expect(runtime.startLab('fixture-k8s')).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.ENV_NOT_READY,
    });
  });

  it('resetK8sNamespaces deletes and recreates only declared lab-* namespaces with kubectl in workstation', async () => {
    const calls: string[][] = [];
    setDockerRunner(async (_cmd, fullArgs): Promise<RunResult> => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      calls.push(args);
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    await resetK8sNamespaces('net-dojo-workstation', ['lab-fixture']);

    expect(calls).toEqual([
      [
        'exec',
        '--user',
        '1000:1000',
        'net-dojo-workstation',
        '/usr/local/bin/kubectl',
        '--kubeconfig',
        '/etc/net-dojo/kubeconfig',
        'delete',
        'namespace',
        'lab-fixture',
        '--ignore-not-found',
        '--wait=true',
      ],
      [
        'exec',
        '--user',
        '1000:1000',
        'net-dojo-workstation',
        '/usr/local/bin/kubectl',
        '--kubeconfig',
        '/etc/net-dojo/kubeconfig',
        'create',
        'namespace',
        'lab-fixture',
      ],
    ]);

    await expect(resetK8sNamespaces('net-dojo-workstation', ['kube-system'])).rejects.toThrow();
    await expect(resetK8sNamespaces('net-dojo-workstation', ['default'])).rejects.toThrow();
  });

  it('Start, Check, and Reset use k8s namespaces and workstation runner', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    const events: string[] = [];
    let runnerUsed: string | null = null;

    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T00:00:00Z' }),
        workstationState: async () => 'running',
        resetNamespaces: async (_container, namespaces) => {
          events.push(`resetNs:${namespaces.join(',')}`);
        },
        runWorkstationSteps: async (_container, steps) => {
          events.push(`steps:${steps.length}`);
        },
      },
      createWorkstationRunner: (container) => {
        runnerUsed = container;
        return async () => ({
          code: 0,
          stdout: JSON.stringify({ data: { status: 'ready' } }),
          stderr: '',
        });
      },
    });

    const startRes = await runtime.startLab('fixture-k8s');
    expect(startRes.attempt.started).toBe(true);
    expect(events).toEqual(['resetNs:lab-fixture', 'steps:1']);

    const checkRes = await runtime.checkLab('fixture-k8s');
    expect(runnerUsed).toBe('net-dojo-workstation');
    expect(checkRes.allPassed).toBe(true);

    const resetRes = await runtime.resetLab('fixture-k8s');
    expect(resetRes.attempt.passed).toBe(false);
    expect(events).toEqual(['resetNs:lab-fixture', 'steps:1', 'resetNs:lab-fixture', 'steps:1']);
  });
});
