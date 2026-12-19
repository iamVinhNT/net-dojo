import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { ExamEngine } from '../src/exam/index.js';
import { clearLabCache, reloadLabs } from '../src/labs/loader/index.js';
import {
  LabRuntime,
  clearSandboxLock,
  resetLabRuntime,
  runDefaultOnBeforeSandboxRecreate,
  setLabRuntime,
} from '../src/labs/runtime/index.js';
import { ProgressStore } from '../src/progress/index.js';
import { buildServer } from '../src/server/index.js';
import {
  buildWorkstationTtydExecArgs,
  closeAllSessions,
  closeSandboxSessions,
  closeDindSessions,
  closeK8sSessions,
  clearReservedPortsForEnv,
  getSession,
  listSessions,
  startSession,
} from '../src/terminal/index.js';
import {
  _resetSessionManagerForTesting,
  _setDockerOpsForTesting,
  _setSessionOptionsForTesting,
} from '../src/terminal/session-manager.js';

const FIXTURES_DIR = path.join(findRepoRoot(), 'tests/fixtures/labs');

describe('Workstation terminal & session cleanup (T12)', () => {
  let prevDataDir: string | undefined;
  let dataDir: string;

  beforeEach(() => {
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-term-k8s-'));
    process.env.NET_DOJO_DATA_DIR = dataDir;
    clearSandboxLock();
    resetLabRuntime();
    _resetSessionManagerForTesting();
    reloadLabs(FIXTURES_DIR);
  });

  afterEach(() => {
    _resetSessionManagerForTesting();
    resetLabRuntime();
    clearSandboxLock();
    clearLabCache();
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('buildWorkstationTtydExecArgs uses bash and unsets credential env before exec', () => {
    const argv = buildWorkstationTtydExecArgs({ ip: '172.20.0.2', port: 7681 });
    expect(argv[0]).toBe('/bin/sh');
    expect(argv[1]).toBe('-c');
    expect(argv[2]).toContain('unset NET_DOJO_TTYD_CREDENTIAL');
    expect(argv[2]).toContain('/usr/local/bin/ttyd');
    expect(argv[2]).toContain('-W bash');
    expect(argv.slice(4)).toEqual(['172.20.0.2', '7681']);
  });

  it('startSession supports env k8s target workstation and rejects invalid node', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(dataDir, 'progress.json')),
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T00:00:00Z' }),
        workstationState: async () => 'running',
        resetNamespaces: async () => {},
        runWorkstationSteps: async () => {},
      },
    });
    setLabRuntime(runtime);

    const execCalls: Array<{ container: string; argv: string[]; env?: Record<string, string> }> = [];
    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.22.0.5',
      execDetached: async (container, argv, env) => {
        execCalls.push({ container, argv, env });
      },
      killTtyd: async () => {},
    });
    _setSessionOptionsForTesting({
      waitForTtyd: async () => true,
      examOwner: () => null,
    });

    await runtime.startLab('fixture-k8s');

    await expect(startSession('k8s', 'dind')).rejects.toMatchObject({
      statusCode: 400,
      code: ERROR_CODES.BAD_REQUEST,
    });

    const session = await startSession('k8s', 'workstation');
    expect(session.env).toBe('k8s');
    expect(session.node).toBe('workstation');
    expect(session.containerName).toBe('net-dojo-workstation');
    expect(execCalls).toHaveLength(1);
    expect(execCalls[0]!.container).toBe('net-dojo-workstation');
    expect(execCalls[0]!.argv[2]).toContain('-W bash');
    expect(execCalls[0]!.env?.NET_DOJO_TTYD_CREDENTIAL).toBe(session.credential);
  });

  it('closeSandboxSessions closes only sandbox sessions, while closeAllSessions and owner-change hook close dind and workstation sessions', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(dataDir, 'progress.json')),
      dind: {
        names: { container: 'net-dojo-dind', network: 'net-dojo-dind-net', volume: 'net-dojo-dind-cache' },
        ensureDind: async () => {},
        resetDindWorkload: async () => {},
        runDindSteps: async () => {},
      },
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T00:00:00Z' }),
        workstationState: async () => 'running',
        resetNamespaces: async () => {},
        runWorkstationSteps: async () => {},
      },
    });
    setLabRuntime(runtime);

    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.22.0.5',
      execDetached: async () => {},
      killTtyd: async () => {},
    });
    _setSessionOptionsForTesting({
      waitForTtyd: async () => true,
      examOwner: () => null,
    });

    const server = buildServer({ logger: false });
    try {
      await runtime.startLab('fixture-dind');
      const dindSession = await startSession('dind', 'dind');
      expect(listSessions()).toHaveLength(1);

      // closeSandboxSessions must NOT close dind sessions
      await closeSandboxSessions();
      expect(getSession(dindSession.id)).toBeDefined();

      // Switching to a k8s lab triggers onBeforeSandboxRecreate -> closeAllSessions
      await runtime.startLab('fixture-k8s');
      expect(getSession(dindSession.id)).toBeUndefined();

      const k8sSession = await startSession('k8s', 'workstation');
      expect(listSessions()).toHaveLength(1);

      // closeSandboxSessions must NOT close k8s sessions either
      await closeSandboxSessions();
      expect(getSession(k8sSession.id)).toBeDefined();

      // The owner-change hook wired by buildServer must close k8s sessions too
      await runDefaultOnBeforeSandboxRecreate();
      expect(getSession(k8sSession.id)).toBeUndefined();
      expect(listSessions()).toHaveLength(0);

      await closeAllSessions();
    } finally {
      await server.close();
    }
  });

  it('starting an exam closes both dind and workstation terminal sessions via default hook', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    const k8sLab = labs.find((l) => l.id === 'fixture-k8s')!;
    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(dataDir, 'progress.json')),
      dind: {
        names: { container: 'net-dojo-dind', network: 'net-dojo-dind-net', volume: 'net-dojo-dind-cache' },
        ensureDind: async () => {},
        resetDindWorkload: async () => {},
        runDindSteps: async () => {},
      },
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T00:00:00Z' }),
        workstationState: async () => 'running',
        resetNamespaces: async () => {},
        runWorkstationSteps: async () => {},
      },
    });
    setLabRuntime(runtime);

    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.22.0.5',
      execDetached: async () => {},
      killTtyd: async () => {},
    });
    _setSessionOptionsForTesting({
      waitForTtyd: async () => true,
      examOwner: () => null,
    });

    const server = buildServer({ logger: false });
    const mockExam = {
      id: 'mock-1',
      title: 'Mock 1',
      minutes: 60 as const,
      passPercent: 70 as const,
      incidents: [{ lab: k8sLab.id, weight: 1 }],
      dir: dataDir,
      labs: [k8sLab],
    };
    const engine = new ExamEngine({
      getMocks: () => [mockExam],
      file: path.join(dataDir, 'exam.json'),
      startSandbox: async () => {},
      deleteSandbox: async () => {},
      onSandboxTaken: () => runtime.onSandboxDeleted(),
    });

    try {
      await runtime.startLab('fixture-dind');
      const dindSession = await startSession('dind', 'dind');
      expect(getSession(dindSession.id)).toBeDefined();

      engine.start('mock-1');
      await engine.whenStarted();
      expect(getSession(dindSession.id)).toBeUndefined();

      await runtime.startLab('fixture-k8s');
      const k8sSession = await startSession('k8s', 'workstation');
      expect(getSession(k8sSession.id)).toBeDefined();

      await engine.abandon();
      engine.start('mock-1');
      await engine.whenStarted();
      expect(getSession(k8sSession.id)).toBeUndefined();
      expect(listSessions()).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('clearReservedPortsForEnv frees only its own env ports and leaves others reserved', async () => {
    const labs = reloadLabs(FIXTURES_DIR);
    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(dataDir, 'progress.json')),
      dind: {
        names: { container: 'net-dojo-dind', network: 'net-dojo-dind-net', volume: 'net-dojo-dind-cache' },
        ensureDind: async () => {},
        resetDindWorkload: async () => {},
        runDindSteps: async () => {},
      },
      k8s: {
        clusterName: 'net-dojo-k8s',
        networkName: 'net-dojo-kind',
        workstationContainer: 'net-dojo-workstation',
        clusterState: async () => ({ state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T00:00:00Z' }),
        workstationState: async () => 'running',
        resetNamespaces: async () => {},
        runWorkstationSteps: async () => {},
      },
    });
    setLabRuntime(runtime);

    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.22.0.5',
      execDetached: async () => {},
      killTtyd: async () => {
        throw new Error('kill failed');
      },
    });
    _setSessionOptionsForTesting({ waitForTtyd: async () => true, examOwner: () => null });

    await runtime.startLab('fixture-dind');
    const dindSession = await startSession('dind', 'dind');
    await closeDindSessions();

    await runtime.startLab('fixture-k8s');
    const k8sSession = await startSession('k8s', 'workstation');
    await closeK8sSessions();

    // Freeing dind ports must NOT free k8sSession.port
    clearReservedPortsForEnv('dind');
    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.22.0.5',
      execDetached: async () => {},
      killTtyd: async () => {},
    });

    const portsAfterDindClear: number[] = [];
    for (let i = 0; i < 99; i++) {
      const s = await startSession('k8s', 'workstation');
      portsAfterDindClear.push(s.port);
      await closeK8sSessions();
    }
    expect(portsAfterDindClear).toContain(dindSession.port);
    expect(portsAfterDindClear).not.toContain(k8sSession.port);

    // Freeing k8s ports now frees k8sSession.port
    clearReservedPortsForEnv('k8s');
    const portsAfterK8sClear: number[] = [];
    for (let i = 0; i < 100; i++) {
      const s = await startSession('k8s', 'workstation');
      portsAfterK8sClear.push(s.port);
      await closeK8sSessions();
    }
    expect(portsAfterK8sClear).toContain(k8sSession.port);
  });
});
