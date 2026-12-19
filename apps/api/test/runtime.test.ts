import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES, LAB_ERROR_CODES, type CheckResult } from '@net-dojo/shared';
import type { LoadedLab } from '../src/labs/loader/index.js';
import { DindError } from '../src/env/dind.js';
import { resetDockerRunner, setDockerRunner } from '../src/docker/index.js';
import {
  EnvNotReadyError,
  InvalidHintLevelError,
  LabBusyError,
  LabNotFoundError,
  LabNotStartedError,
  LabRuntime,
  LabSetupFailedError,
  clearSandboxLock,
  runDindSteps,
  withSandboxLock,
  type EvaluateChecksFn,
  type SandboxOps,
} from '../src/labs/runtime/index.js';
import { ProgressStore } from '../src/progress/index.js';

function makeLab(overrides: Partial<LoadedLab> = {}): LoadedLab {
  return {
    id: 'fixture-gateway',
    title: 'Gateway lab',
    module: 1,
    competencies: ['net.1.routing'],
    kind: 'incident',
    level: 1,
    minutes: 10,
    env: 'sandbox',
    objectives: ['Fix forwarding'],
    topology: {
      nodes: ['client', 'router'],
      links: [{ a: 'client:eth0', b: 'router:eth0' }],
      addresses: { 'client:eth0': ['10.10.1.2/24'], 'router:eth0': ['10.10.1.1/24'] },
      routes: {},
    },
    setup: { steps: [] },
    checks: [
      {
        id: 'c1',
        description: 'Check 1',
        type: 'exec-output',
        node: 'router',
        argv: ['/usr/sbin/sysctl', '-n', 'net.ipv4.ip_forward'],
        equals: '1',
        weight: 1,
        timeoutMs: 3000,
        retryMs: 0,
      },
    ],
    hints: ['Hint 1', 'Hint 2', 'Hint 3'],
    dir: '/tmp/fake',
    lesson: '# Lesson',
    solution: {
      steps: [{ node: 'router', argv: ['/usr/sbin/sysctl', '-w', 'net.ipv4.ip_forward=1'] }],
      explanation: 'Enable ip_forward on router.',
    },
    ...overrides,
  };
}

describe('LabRuntime', () => {
  let tmpDir: string;
  let progressFile: string;
  let progress: ProgressStore;
  let labs: LoadedLab[];
  let startSandboxMock: ReturnType<typeof vi.fn<SandboxOps['startSandbox']>>;
  let evaluateChecksMock: ReturnType<typeof vi.fn<EvaluateChecksFn>>;

  beforeEach(() => {
    clearSandboxLock();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-runtime-test-'));
    progressFile = path.join(tmpDir, 'progress.json');
    progress = new ProgressStore(progressFile, { now: () => new Date('2026-12-16T08:00:00.000Z') });
    labs = [makeLab(), makeLab({ id: 'other-lab', title: 'Other' })];
    startSandboxMock = vi.fn<SandboxOps['startSandbox']>().mockResolvedValue(undefined);
    evaluateChecksMock = vi.fn<EvaluateChecksFn>().mockResolvedValue({
      allPassed: false,
      checks: [{ id: 'c1', passed: false, weight: 1, message: 'Expected 1, got 0' }],
    });
  });

  afterEach(() => {
    resetDockerRunner();
    clearSandboxLock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function createRuntime(now = () => new Date('2026-12-16T08:00:00.000Z')) {
    return new LabRuntime({
      getLabs: () => labs,
      progress,
      sandbox: {
        containerName: 'net-dojo-test-sandbox',
        startSandbox: startSandboxMock,
      },
      evaluateChecks: evaluateChecksMock,
      createNodeRunner: () => async () => ({ code: 0, stdout: '', stderr: '' }),
      now,
      logger: { error: vi.fn() },
    });
  }

  it('rejects unknown lab with LabNotFoundError (404)', async () => {
    const rt = createRuntime();
    await expect(rt.startLab('missing')).rejects.toThrow(LabNotFoundError);
    await expect(rt.checkLab('missing')).rejects.toThrow(LabNotFoundError);
    await expect(rt.resetLab('missing')).rejects.toThrow(LabNotFoundError);
    expect(() => rt.getHint('missing', 1)).toThrow(LabNotFoundError);
    expect(() => rt.getSolution('missing')).toThrow(LabNotFoundError);
  });

  it('clears active lab A when starting lab B fails so Check A returns LAB_NOT_STARTED', async () => {
    const rt = createRuntime();
    await rt.startLab('fixture-gateway');
    expect(rt.getProgressState('fixture-gateway').attempt.started).toBe(true);

    startSandboxMock.mockRejectedValueOnce(new Error('setup boom'));
    await expect(rt.startLab('other-lab')).rejects.toThrow(LabSetupFailedError);

    expect(rt.getProgressState('fixture-gateway').attempt.started).toBe(false);
    await expect(rt.checkLab('fixture-gateway')).rejects.toThrow(LabNotStartedError);
  });

  it('rejects unsupported non-sandbox lab on Start with ENV_NOT_READY (409)', async () => {
    labs = [makeLab({ id: 'k8s-lab', env: 'k8s', topology: undefined, namespaces: ['lab-test'] })];
    const rt = createRuntime();
    await expect(rt.startLab('k8s-lab')).rejects.toThrow(EnvNotReadyError);
    try {
      await rt.startLab('k8s-lab');
    } catch (err) {
      expect((err as EnvNotReadyError).code).toBe(ERROR_CODES.ENV_NOT_READY);
      expect((err as EnvNotReadyError).statusCode).toBe(409);
    }
  });

  it('rejects concurrent sandbox operations with LAB_BUSY (409) without queuing', async () => {
    let resolveStart!: () => void;
    startSandboxMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
    );

    const rt = createRuntime();
    const first = rt.startLab('fixture-gateway');

    await expect(rt.startLab('other-lab')).rejects.toThrow(LabBusyError);
    await expect(withSandboxLock(async () => {})).rejects.toThrow(LabBusyError);

    resolveStart();
    await first;
  });

  it('rejects Check and Reset with LAB_NOT_STARTED (409) when lab is not active', async () => {
    const rt = createRuntime();
    await expect(rt.checkLab('fixture-gateway')).rejects.toThrow(LabNotStartedError);
    await expect(rt.resetLab('fixture-gateway')).rejects.toThrow(LabNotStartedError);

    await rt.startLab('fixture-gateway');
    // Starting another lab deactivates the first
    await rt.startLab('other-lab');
    await expect(rt.checkLab('fixture-gateway')).rejects.toThrow(LabNotStartedError);
    expect(rt.getProgressState('fixture-gateway').attempt.started).toBe(false);
  });

  it('sanitizes setup failures into LAB_SETUP_FAILED (500) without leaking host paths', async () => {
    startSandboxMock.mockRejectedValue(new Error('ENOENT: /home/vinhnt/secret/path/file failed'));
    const rt = createRuntime();

    try {
      await rt.startLab('fixture-gateway');
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(LabSetupFailedError);
      expect((err as LabSetupFailedError).code).toBe(LAB_ERROR_CODES.LAB_SETUP_FAILED);
      expect((err as LabSetupFailedError).statusCode).toBe(500);
      expect((err as LabSetupFailedError).message).not.toContain('/home/vinhnt');
    }
  });

  it('enforces sequential hints 1..3 without requiring lab start and updates hintLevel', () => {
    const rt = createRuntime();

    expect(() => rt.getHint('fixture-gateway', 2)).toThrow(InvalidHintLevelError);
    expect(() => rt.getHint('fixture-gateway', 0)).toThrow(InvalidHintLevelError);
    expect(() => rt.getHint('fixture-gateway', 4)).toThrow(InvalidHintLevelError);

    const h1 = rt.getHint('fixture-gateway', 1);
    expect(h1).toMatchObject({ level: 1, hint: 'Hint 1' });
    expect(h1.attempt.hintLevel).toBe(1);

    // Can re-read level 1
    expect(rt.getHint('fixture-gateway', 1).attempt.hintLevel).toBe(1);
    // Cannot jump to 3
    expect(() => rt.getHint('fixture-gateway', 3)).toThrow(InvalidHintLevelError);

    const h2 = rt.getHint('fixture-gateway', 2);
    expect(h2.attempt.hintLevel).toBe(2);

    const h3 = rt.getHint('fixture-gateway', 3);
    expect(h3.attempt.hintLevel).toBe(3);
  });

  it('tracks assisted flag on pass when hint or solution was opened', async () => {
    const rt = createRuntime();
    await rt.startLab('fixture-gateway');

    // Hint opened -> assisted
    rt.getHint('fixture-gateway', 1);
    evaluateChecksMock.mockResolvedValueOnce({
      allPassed: true,
      checks: [{ id: 'c1', passed: true, weight: 1, message: 'ok' }],
    });

    const check1 = await rt.checkLab('fixture-gateway');
    expect(check1.allPassed).toBe(true);
    expect(check1.attempt.passed).toBe(true);
    expect(progress.getLab('fixture-gateway')?.assisted).toBe(true);
    expect(progress.getLab('fixture-gateway')?.passedAt).toBe('2026-12-16T08:00:00.000Z');

    // Second lab: solution shown -> assisted
    await rt.startLab('other-lab');
    const sol = rt.getSolution('other-lab');
    expect(sol.explanation).toBe('Enable ip_forward on router.');
    expect(sol.attempt.solutionShown).toBe(true);

    evaluateChecksMock.mockResolvedValueOnce({
      allPassed: true,
      checks: [{ id: 'c1', passed: true, weight: 1, message: 'ok' }],
    });
    await rt.checkLab('other-lab');
    expect(progress.getLab('other-lab')?.assisted).toBe(true);
  });

  it('returns allPassed false when any check has error: true', async () => {
    const rt = createRuntime();
    await rt.startLab('fixture-gateway');

    const errorChecks: CheckResult[] = [
      { id: 'c1', passed: true, weight: 1, message: 'ok', error: true },
    ];
    evaluateChecksMock.mockResolvedValueOnce({
      allPassed: true,
      checks: errorChecks,
    });

    const res = await rt.checkLab('fixture-gateway');
    expect(res.allPassed).toBe(false);
    expect(res.progressSaved).toBe(false);
    expect(res.attempt.passed).toBe(false);
    expect(progress.getLab('fixture-gateway')).toBeUndefined();
    expect(progress.getAll().labs).toEqual({});
  });

  it('reports progressSaved: false when progress write fails or file is corrupt, then saves later passes', async () => {
    fs.writeFileSync(progressFile, '{corrupt', 'utf8');
    const rt = createRuntime();
    await rt.startLab('fixture-gateway');

    evaluateChecksMock.mockResolvedValue({
      allPassed: true,
      checks: [{ id: 'c1', passed: true, weight: 1, message: 'ok' }],
    });

    const first = await rt.checkLab('fixture-gateway');
    expect(first.allPassed).toBe(true);
    expect(first.progressSaved).toBe(false);
    expect(fs.existsSync(progressFile)).toBe(false);

    const second = await rt.checkLab('fixture-gateway');
    expect(second.allPassed).toBe(true);
    expect(second.progressSaved).toBe(true);
    expect(fs.existsSync(progressFile)).toBe(true);
    expect(rt.getProgressState('fixture-gateway').passed).toBe(true);
  });

  it('keeps active lab when Start or Reset fails before removing the running container (AC8)', async () => {
    const sandboxStateMock = vi.fn().mockResolvedValue({
      state: 'running',
      imageTag: 'net-dojo-sandbox:0123456789abcdef',
      startedAt: '2026-12-16T08:00:00.000Z',
    });
    const rt = new LabRuntime({
      getLabs: () => labs,
      progress,
      sandbox: {
        containerName: 'net-dojo-test-sandbox',
        startSandbox: startSandboxMock,
        sandboxState: sandboxStateMock,
      },
      evaluateChecks: evaluateChecksMock,
      createNodeRunner: () => async () => ({ code: 0, stdout: '', stderr: '' }),
      now: () => new Date('2026-12-16T08:00:00.000Z'),
      logger: { error: vi.fn() },
    });

    await rt.startLab('fixture-gateway');
    startSandboxMock.mockRejectedValueOnce(new Error('Sandbox image tag is missing'));
    await expect(rt.startLab('other-lab')).rejects.toThrow(LabSetupFailedError);

    expect(rt.getProgressState('fixture-gateway').attempt.started).toBe(true);
    const checkAfterStartFail = await rt.checkLab('fixture-gateway');
    expect(checkAfterStartFail.allPassed).toBe(false);

    startSandboxMock.mockRejectedValueOnce(new Error('Sandbox image tag is missing'));
    await expect(rt.resetLab('fixture-gateway')).rejects.toThrow(LabSetupFailedError);

    expect(rt.getProgressState('fixture-gateway').attempt.started).toBe(true);
    await expect(rt.checkLab('fixture-gateway')).resolves.toMatchObject({ allPassed: false });
  });

  it('rebuilds sandbox on Reset and clears passed and lastResult while keeping hint/solution flags', async () => {
    const rt = createRuntime();
    await rt.startLab('fixture-gateway');
    rt.getHint('fixture-gateway', 1);
    rt.getSolution('fixture-gateway');

    evaluateChecksMock.mockResolvedValueOnce({
      allPassed: true,
      checks: [{ id: 'c1', passed: true, weight: 1, message: 'ok' }],
    });
    await rt.checkLab('fixture-gateway');

    const resetRes = await rt.resetLab('fixture-gateway');
    expect(startSandboxMock).toHaveBeenCalledTimes(2);
    expect(resetRes.attempt).toMatchObject({
      started: true,
      hintLevel: 1,
      solutionShown: true,
      passed: false,
    });
    expect(resetRes.attempt.lastResult).toBeUndefined();
  });

  it('calls createNodeRunner without sysAdmin options', async () => {
    const createRunnerSpy = vi.fn(() => async () => ({ code: 0, stdout: '', stderr: '' }));
    labs = [
      makeLab({ id: 'normal-lab' }),
      makeLab({ id: 'mod2-lab', module: 2 }),
    ];
    const rt = new LabRuntime({
      getLabs: () => labs,
      progress,
      sandbox: { containerName: 'net-dojo-test-sandbox', startSandbox: startSandboxMock },
      evaluateChecks: evaluateChecksMock,
      createNodeRunner: createRunnerSpy,
      logger: { error: vi.fn() },
    });

    await rt.startLab('normal-lab');
    await rt.checkLab('normal-lab');
    expect(createRunnerSpy).toHaveBeenLastCalledWith('net-dojo-test-sandbox');

    await rt.startLab('mod2-lab');
    await rt.checkLab('mod2-lab');
    expect(createRunnerSpy).toHaveBeenLastCalledWith('net-dojo-test-sandbox');
  });

  it('runs dind lab Start, Check, Reset via ensureDind, resetDindWorkload, and dind setup steps', async () => {
    const dindLab = makeLab({
      id: 'fixture-dind',
      module: 11,
      competencies: ['net.11.docker-bridge-ports'],
      env: 'dind',
      topology: undefined,
      setup: {
        steps: [{ node: 'dind', argv: ['docker', 'run', '-d', '--name', 'setup-box', 'busybox', 'sleep', '60'] }],
      },
      checks: [
        {
          id: 'c1',
          description: 'Check dind',
          type: 'exec-output',
          node: 'dind',
          argv: ['docker', 'ps', '-q'],
          equals: 'ok',
          weight: 1,
          timeoutMs: 3000,
          retryMs: 0,
        },
      ],
      solution: {
        steps: [{ node: 'dind', argv: ['docker', 'run', '-d', '--name', 'worker', 'busybox', 'sleep', '60'] }],
        explanation: 'Run worker',
      },
    });
    labs = [dindLab, makeLab({ id: 'sandbox-lab' })];

    const callOrder: string[] = [];
    const ensureDindMock = vi.fn(async () => {
      callOrder.push('ensureDind');
    });
    const resetDindWorkloadMock = vi.fn(async () => {
      callOrder.push('resetDindWorkload');
    });
    const runDindStepsMock = vi.fn(async () => {
      callOrder.push('runDindSteps');
    });
    const onBeforeRecreateMock = vi.fn(async () => {
      callOrder.push('onBeforeSandboxRecreate');
    });
    const createDindRunnerSpy = vi.fn(() => async () => ({ code: 0, stdout: 'ok', stderr: '' }));

    const rt = new LabRuntime({
      getLabs: () => labs,
      progress,
      sandbox: { containerName: 'net-dojo-test-sandbox', startSandbox: startSandboxMock },
      dind: {
        names: {
          container: 'net-dojo-test-dind-c',
          network: 'net-dojo-test-dind-n',
          volume: 'net-dojo-test-dind-v',
        },
        ensureDind: ensureDindMock,
        resetDindWorkload: resetDindWorkloadMock,
        dindState: async () => ({ state: 'running', imageTag: 'docker:29-dind', startedAt: '2026-12-17T00:00:00Z' }),
        runDindSteps: runDindStepsMock,
      },
      evaluateChecks: evaluateChecksMock,
      createDindRunner: createDindRunnerSpy,
      onBeforeSandboxRecreate: onBeforeRecreateMock,
      logger: { error: vi.fn() },
    });

    const startRes = await rt.startLab('fixture-dind');
    expect(startRes.attempt.started).toBe(true);
    expect(callOrder).toEqual(['onBeforeSandboxRecreate', 'ensureDind', 'resetDindWorkload', 'runDindSteps']);
    expect(startSandboxMock).not.toHaveBeenCalled();

    // onSandboxDeleted must NOT clear an active dind lab
    rt.onSandboxDeleted();
    expect(rt.getActiveLab()?.id).toBe('fixture-dind');

    await rt.checkLab('fixture-dind');
    expect(createDindRunnerSpy).toHaveBeenCalledWith('net-dojo-test-dind-c');

    await rt.resetLab('fixture-dind');
    expect(resetDindWorkloadMock).toHaveBeenCalledTimes(2);
    expect(runDindStepsMock).toHaveBeenCalledTimes(2);
    expect(startSandboxMock).not.toHaveBeenCalled();

    // onDindDeleted clears active dind lab, but leaves an active sandbox lab intact
    rt.onDindDeleted();
    await expect(rt.checkLab('fixture-dind')).rejects.toThrow(LabNotStartedError);

    await rt.startLab('sandbox-lab');
    rt.onDindDeleted();
    expect(rt.getActiveLab()?.id).toBe('sandbox-lab');
  });

  it.each([
    [ERROR_CODES.IMAGE_PRELOAD_FAILED, 'Failed to preload image "busybox"'],
    [ERROR_CODES.TOOL_CHECKSUM_MISMATCH, 'ttyd sha256 mismatch'],
  ] as const)('maps DindError(%s) from ensureDind to LabRuntimeError with preserved code', async (code, message) => {
    const dindLab = makeLab({
      id: 'fixture-dind',
      module: 11,
      competencies: ['net.11.docker-bridge-ports'],
      env: 'dind',
      topology: undefined,
    });
    labs = [dindLab];
    const rt = new LabRuntime({
      getLabs: () => labs,
      progress,
      dind: {
        names: {
          container: 'net-dojo-test-dind-c',
          network: 'net-dojo-test-dind-n',
          volume: 'net-dojo-test-dind-v',
        },
        ensureDind: async () => {
          throw new DindError(code, message);
        },
        resetDindWorkload: async () => {},
        dindState: async () => ({ state: 'error', imageTag: null, startedAt: null, error: message }),
      },
      logger: { error: vi.fn() },
    });

    await expect(rt.startLab('fixture-dind')).rejects.toMatchObject({
      name: 'LabRuntimeError',
      code,
      message,
      statusCode: 500,
    });
  });

  it('runDindSteps invokes executeDocker with exact exec <dind> <argv>', async () => {
    const calls: string[][] = [];
    setDockerRunner(async (_cmd, fullArgs) => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      calls.push(args);
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    await runDindSteps('net-dojo-test-dind-c', [
      { node: 'dind', argv: ['/usr/local/bin/docker', 'ps', '-a'] },
    ]);

    expect(calls).toEqual([
      [
        'exec',
        'net-dojo-test-dind-c',
        '/usr/bin/timeout',
        '-k',
        '5',
        '30',
        '/usr/local/bin/docker',
        'ps',
        '-a',
      ],
    ]);
  });
});
