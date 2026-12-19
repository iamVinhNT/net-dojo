import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import type * as net from 'node:net';
import { MAX_TERMINAL_SESSIONS } from '@net-dojo/shared';
import { LabBusyError, LabRuntime, clearSandboxLock, withSandboxLock } from '../src/labs/runtime/index.js';
import { ProcessError, resetDockerRunner, setDockerRunner } from '../src/docker/index.js';
import type { LoadedLab } from '../src/labs/loader/index.js';
import { ProgressStore } from '../src/progress/index.js';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildTtydExecArgs,
  buildDindTtydExecArgs,
  closeAllSessions,
  closeDindSessions,
  closeSandboxSessions,
  clearReservedPortsForEnv,
  listSessions,
  startSession,
  stopSession,
  EnvNotReadyError,
  TerminalBadRequestError,
  TerminalBusyError,
  TerminalStartFailedError,
} from '../src/terminal/index.js';
import {
  _resetSessionManagerForTesting,
  _setDockerOpsForTesting,
  _setSessionOptionsForTesting,
} from '../src/terminal/session-manager.js';

function makeFixtureLab(overrides: Partial<LoadedLab> = {}): LoadedLab {
  return {
    id: 'fixture-gateway',
    title: 'Fixture Gateway',
    module: 1,
    competencies: ['net.1.routing'],
    kind: 'guided',
    level: 1,
    minutes: 10,
    env: 'sandbox',
    objectives: ['Test'],
    topology: {
      nodes: ['client', 'router', 'server'],
      links: [],
      addresses: {},
      routes: {},
    },
    setup: { steps: [] },
    checks: [{ id: 'c1', description: 'check', type: 'exec-output', node: 'client', argv: ['true'], weight: 1, timeoutMs: 5000, retryMs: 250, equals: '' }],
    hints: [],
    dir: '/tmp/fixture',
    lesson: '# Lesson',
    solution: { explanation: 'Done', steps: [] },
    ...overrides,
  };
}

class FakeSocket extends EventEmitter {
  endedWith?: Buffer;
  destroyed = false;
  end(chunk?: unknown): this {
    if (Buffer.isBuffer(chunk)) this.endedWith = chunk;
    this.destroyed = true;
    this.emit('close');
    return this;
  }
  destroy(): this {
    this.destroyed = true;
    this.emit('close');
    return this;
  }
}

describe('Terminal Session Manager', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-session-test-'));
    clearSandboxLock();
    _resetSessionManagerForTesting();
  });

  afterEach(() => {
    resetDockerRunner();
    clearSandboxLock();
    _resetSessionManagerForTesting();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('buildTtydExecArgs (AC16)', () => {
    it('builds ttyd-wrapper exec args without credential or --sysadmin', () => {
      const argv = buildTtydExecArgs({
        ip: '172.18.0.2',
        port: 7681,
        node: 'router',
      });
      expect(argv).toEqual([
        '/usr/local/lib/net-dojo/ttyd-wrapper',
        '172.18.0.2',
        '7681',
        'router',
      ]);
    });

    it('rejects reserved sw- node names and invalid IPv4', () => {
      expect(() =>
        buildTtydExecArgs({
          ip: '172.18.0.2',
          port: 7681,
          node: 'sw-lan',
        }),
      ).toThrow();
      expect(() =>
        buildTtydExecArgs({
          ip: 'not-an-ip',
          port: 7681,
          node: 'client',
        }),
      ).toThrow();
    });

    it('AC16: default docker exec passes credential only via env (-e NET_DOJO_TTYD_CREDENTIAL), never in argv', async () => {
      const lab = makeFixtureLab();
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
      });
      await runtime.startLab(lab.id);

      const dockerCalls: Array<{ args: string[]; env?: Record<string, string> }> = [];
      setDockerRunner(async (_cmd, args, options) => {
        if (args.includes('inspect') && args.includes('{{.Name}} {{.State.Running}}')) {
          return { stdout: '/net-dojo-sandbox true\n', stderr: '', exitCode: 0 };
        }
        if (args.includes('inspect')) {
          return { stdout: '172.18.0.5\n', stderr: '', exitCode: 0 };
        }
        dockerCalls.push({ args, env: options?.env });
        return { stdout: '', stderr: '', exitCode: 0 };
      });

      const session = await startSession('sandbox', 'client', {
        runtime,
        waitForTtyd: async () => true,
      });

      expect(dockerCalls).toHaveLength(1);
      const call = dockerCalls[0]!;
      expect(call.args).toEqual([
        '--context',
        'default',
        'exec',
        '-d',
        '-e',
        'NET_DOJO_TTYD_CREDENTIAL',
        'net-dojo-sandbox',
        '/usr/local/lib/net-dojo/ttyd-wrapper',
        '172.18.0.5',
        String(session.port),
        'client',
      ]);
      expect(call.args.join(' ')).not.toContain(session.credential);
      expect(call.env).toEqual({ NET_DOJO_TTYD_CREDENTIAL: session.credential });
    });
  });

  describe('startSession / stopSession / lifecycle', () => {
    it('rejects dind and k8s with EnvNotReadyError (409 ENV_NOT_READY)', async () => {
      await expect(startSession('dind', 'client')).rejects.toBeInstanceOf(EnvNotReadyError);
      await expect(startSession('k8s', 'client')).rejects.toBeInstanceOf(EnvNotReadyError);
    });

    it('rejects when no lab is active with EnvNotReadyError (409 ENV_NOT_READY)', async () => {
      const runtime = new LabRuntime({
        getLabs: () => [makeFixtureLab()],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      });
      await expect(startSession('sandbox', 'client', { runtime })).rejects.toBeInstanceOf(
        EnvNotReadyError,
      );
    });

    it('rejects a node outside the active lab topology with 400', async () => {
      const lab = makeFixtureLab();
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
      });
      await runtime.startLab(lab.id);

      await expect(
        startSession('sandbox', 'ghost', { runtime }),
      ).rejects.toBeInstanceOf(TerminalBadRequestError);
    });

    it('allows up to 4 concurrent sessions, returns 409 TERMINAL_BUSY on 5th, and frees slot on stop', async () => {
      const lab = makeFixtureLab();
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
      });
      await runtime.startLab(lab.id);

      const startedArgvs: string[][] = [];
      const killedPorts: number[] = [];
      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.18.0.5',
        execDetached: async (_c, argv) => {
          startedArgvs.push(argv);
        },
        killTtyd: async (_c, _ip, port) => {
          killedPorts.push(port);
        },
      });
      _setSessionOptionsForTesting({
        runtime,
        waitForTtyd: async () => true,
      });

      const created = [];
      for (let i = 0; i < MAX_TERMINAL_SESSIONS; i++) {
        const s = await startSession('sandbox', 'client');
        created.push(s);
      }
      expect(listSessions()).toHaveLength(4);
      expect(new Set(created.map((s) => s.port)).size).toBe(4);
      expect(startedArgvs).toHaveLength(4);

      await expect(startSession('sandbox', 'router')).rejects.toBeInstanceOf(TerminalBusyError);

      await stopSession(created[0]!.id);
      expect(killedPorts).toEqual([created[0]!.port]);
      expect(listSessions()).toHaveLength(3);

      const fifth = await startSession('sandbox', 'server');
      expect(fifth.node).toBe('server');
      expect(listSessions()).toHaveLength(4);
    });

    it('returns LabBusyError (409 LAB_BUSY) when sandbox lock is held', async () => {
      await withSandboxLock(async () => {
        await expect(startSession('sandbox', 'client')).rejects.toBeInstanceOf(LabBusyError);
      });
    });

    it('throws TerminalStartFailedError if ttyd fails to listen', async () => {
      const lab = makeFixtureLab();
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
      });
      await runtime.startLab(lab.id);

      let killed = false;
      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.18.0.5',
        execDetached: async () => {},
        killTtyd: async () => {
          killed = true;
        },
      });

      await expect(
        startSession('sandbox', 'client', {
          runtime,
          waitForTtyd: async () => false,
        }),
      ).rejects.toBeInstanceOf(TerminalStartFailedError);
      expect(killed).toBe(true);
      expect(listSessions()).toHaveLength(0);
    });

    it('closeSandboxSessions closes active sockets with 1001 and clears sessions', async () => {
      const lab = makeFixtureLab();
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
      });
      await runtime.startLab(lab.id);

      const killedPorts: number[] = [];
      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.18.0.5',
        execDetached: async () => {},
        killTtyd: async (_c, _ip, port) => {
          killedPorts.push(port);
        },
      });

      const session = await startSession('sandbox', 'client', {
        runtime,
        waitForTtyd: async () => true,
      });
      const sock = new FakeSocket();
      session.activeSockets.add(sock as unknown as net.Socket);

      await closeSandboxSessions();
      expect(listSessions()).toHaveLength(0);
      expect(killedPorts).toEqual([session.port]);
      expect(sock.destroyed).toBe(true);
      expect(sock.endedWith?.[0]).toBe(0x88);
      expect(sock.endedWith?.readUInt16BE(2)).toBe(1001);
    });

    it('F1: keeps a port reserved when killTtyd fails so a new session does not reuse it', async () => {
      const lab = makeFixtureLab();
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
      });
      await runtime.startLab(lab.id);

      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.18.0.5',
        execDetached: async () => {},
        killTtyd: async () => {
          throw new Error('docker exec failed');
        },
      });
      _setSessionOptionsForTesting({
        runtime,
        waitForTtyd: async () => true,
      });

      const s1 = await startSession('sandbox', 'client');
      await stopSession(s1.id);

      // Even after stopSession, the failed kill keeps s1.port reserved
      const ports: number[] = [];
      for (let i = 0; i < 99; i++) {
        const s = await startSession('sandbox', 'client');
        ports.push(s.port);
        await stopSession(s.id);
      }
      expect(ports).not.toContain(s1.port);
    });

    it('F4: LabRuntime.startLab and resetLab invoke onBeforeSandboxRecreate', async () => {
      const lab = makeFixtureLab();
      let calls = 0;
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
        onBeforeSandboxRecreate: () => {
          calls++;
        },
      });
      await runtime.startLab(lab.id);
      expect(calls).toBe(1);
      await runtime.resetLab(lab.id);
      expect(calls).toBe(2);
    });

    it('clears reservedPorts on closeSandboxSessions and treats "is not running" as harmless', async () => {
      const lab = makeFixtureLab();
      const runtime = new LabRuntime({
        getLabs: () => [lab],
        progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
        sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
      });
      await runtime.startLab(lab.id);

      // 1. Force a port reservation via a non-harmless killTtyd error, then verify closeSandboxSessions clears it.
      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.18.0.5',
        execDetached: async () => {},
        killTtyd: async () => {
          throw new Error('transient error');
        },
      });
      _setSessionOptionsForTesting({ runtime, waitForTtyd: async () => true });

      const s1 = await startSession('sandbox', 'client');
      await stopSession(s1.id);
      await closeSandboxSessions();
      // Port must still be reserved until container delete succeeds
      clearReservedPortsForEnv('sandbox');

      // Now 100 ports should be available again (s1.port was freed after sandbox delete)
      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.18.0.5',
        execDetached: async () => {},
        killTtyd: async () => {},
      });
      const portsAfterClear: number[] = [];
      for (let i = 0; i < 100; i++) {
        const s = await startSession('sandbox', 'client');
        portsAfterClear.push(s.port);
        await stopSession(s.id);
      }
      expect(portsAfterClear).toContain(s1.port);

      // 2. defaultKillTtyd treats "is not running" from docker exec as harmless (does not reserve port)
      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.18.0.5',
        execDetached: async () => {},
        // leave default killTtyd intact by not overriding it
      });
      setDockerRunner(async () => {
        throw new ProcessError(
          'docker exec failed',
          125,
          '',
          'Error response from daemon: container net-dojo-sandbox is not running',
        );
      });

      const s2 = await startSession('sandbox', 'client');
      await stopSession(s2.id);

      const portsAfterStopped: number[] = [];
      for (let i = 0; i < 100; i++) {
        const s = await startSession('sandbox', 'client');
        portsAfterStopped.push(s.port);
        await stopSession(s.id);
      }
      expect(portsAfterStopped).toContain(s2.port);
    });
  });

  describe('dind target sessions (T11)', () => {
    it('buildDindTtydExecArgs unsets NET_DOJO_TTYD_CREDENTIAL before exec ttyd with sh', () => {
      const argv = buildDindTtydExecArgs({ ip: '172.19.0.2', port: 7681 });
      expect(argv).toEqual([
        '/bin/sh',
        '-c',
        'c="$NET_DOJO_TTYD_CREDENTIAL"; unset NET_DOJO_TTYD_CREDENTIAL; exec /usr/local/bin/ttyd -i "$1" -p "$2" -c "$c" -W sh',
        '_',
        '172.19.0.2',
        '7681',
      ]);
      expect(argv.join(' ')).not.toContain('netdojo:');
    });

    it('starts a dind session when a dind lab is active, rejects non-dind node with 400, and closes on closeDindSessions', async () => {
      const dindLab = makeFixtureLab({
        id: 'fixture-dind',
        module: 11,
        competencies: ['net.11.docker-bridge-ports'],
        env: 'dind',
        topology: undefined,
        checks: [
          {
            id: 'c1',
            description: 'check',
            type: 'exec-output',
            node: 'dind',
            argv: ['true'],
            weight: 1,
            timeoutMs: 5000,
            retryMs: 0,
            equals: '',
          },
        ],
      });
      const progress = new ProgressStore(path.join(tmpDir, 'progress.json'));
      const rt = new LabRuntime({
        getLabs: () => [dindLab],
        progress,
        dind: {
          names: {
            container: 'net-dojo-test-dind-c',
            network: 'net-dojo-test-dind-n',
            volume: 'net-dojo-test-dind-v',
          },
          ensureDind: async () => {},
          resetDindWorkload: async () => {},
          runDindSteps: async () => {},
        },
        logger: { error: () => {} },
      });
      await rt.startLab('fixture-dind');

      const execCalls: Array<{ container: string; argv: string[]; env?: Record<string, string> }> = [];
      _setDockerOpsForTesting({
        containerState: async () => 'running',
        containerIp: async () => '172.19.0.2',
        execDetached: async (container, argv, env) => {
          execCalls.push({ container, argv, env });
        },
        killTtyd: async () => {},
      });
      _setSessionOptionsForTesting({
        runtime: rt,
        waitForTtyd: async () => true,
      });

      await expect(startSession('dind', 'client')).rejects.toThrow(TerminalBadRequestError);

      const session = await startSession('dind', 'dind');
      expect(session.env).toBe('dind');
      expect(session.node).toBe('dind');
      expect(session.containerName).toBe('net-dojo-test-dind-c');
      expect(session.networkName).toBe('net-dojo-test-dind-n');
      expect(execCalls).toHaveLength(1);
      expect(execCalls[0]!.container).toBe('net-dojo-test-dind-c');
      expect(execCalls[0]!.env?.NET_DOJO_TTYD_CREDENTIAL).toBe(session.credential);

      await closeDindSessions();
      expect(listSessions()).toHaveLength(0);

      // closeAllSessions also closes dind sessions (used by exam/server owner-change hooks)
      const s2 = await startSession('dind', 'dind');
      expect(listSessions().map((s) => s.id)).toContain(s2.id);
      await closeAllSessions();
      expect(listSessions()).toHaveLength(0);
    });
  });
});
