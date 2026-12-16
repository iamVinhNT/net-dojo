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
  closeSandboxSessions,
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
    learner: { sysAdmin: false },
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

  describe('buildTtydExecArgs (A5)', () => {
    it('omits --sysadmin for a normal lab', () => {
      const argv = buildTtydExecArgs({
        ip: '172.18.0.2',
        port: 7681,
        credential: 'netdojo:secret',
        node: 'router',
        sysAdmin: false,
      });
      expect(argv).toEqual([
        '/usr/local/bin/ttyd',
        '-i',
        '172.18.0.2',
        '-p',
        '7681',
        '-c',
        'netdojo:secret',
        '-W',
        '/usr/local/bin/node-shell',
        'router',
      ]);
    });

    it('inserts --sysadmin before <node> when learner.sysAdmin is true', () => {
      const argv = buildTtydExecArgs({
        ip: '172.18.0.2',
        port: 7682,
        credential: 'netdojo:secret',
        node: 'client',
        sysAdmin: true,
      });
      expect(argv).toEqual([
        '/usr/local/bin/ttyd',
        '-i',
        '172.18.0.2',
        '-p',
        '7682',
        '-c',
        'netdojo:secret',
        '-W',
        '/usr/local/bin/node-shell',
        '--sysadmin',
        'client',
      ]);
    });

    it('rejects reserved sw- node names and invalid IPv4', () => {
      expect(() =>
        buildTtydExecArgs({
          ip: '172.18.0.2',
          port: 7681,
          credential: 'netdojo:s',
          node: 'sw-lan',
          sysAdmin: false,
        }),
      ).toThrow();
      expect(() =>
        buildTtydExecArgs({
          ip: 'not-an-ip',
          port: 7681,
          credential: 'netdojo:s',
          node: 'client',
          sysAdmin: false,
        }),
      ).toThrow();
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

      // Now 100 ports should be available again (s1.port was freed by closeSandboxSessions)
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
});
