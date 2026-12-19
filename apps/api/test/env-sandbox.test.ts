import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Lab } from '@net-dojo/shared';
import {
  ForeignNameError,
  ProcessError,
  resetDockerRunner,
  setDockerRunner,
  type DockerRunner,
} from '../src/docker/index.js';
import {
  SANDBOX_CAP_ADD,
  SANDBOX_TMPFS_PATHS,
  buildSandboxRunArgs,
  deleteSandbox,
  readSandboxImageTag,
  resolveSandboxName,
  runSteps,
  sandboxState,
  startSandbox,
} from '../src/env/sandbox.js';
import { resetKindRunner, setKindRunner } from '../src/env/k8s.js';
import { buildServer } from '../src/server/index.js';
import { injectLocal } from './helpers/inject.js';

interface RecordedCall {
  cmd: string;
  args: string[];
  input?: string;
}

function makeSampleLab(overrides: Partial<Lab> = {}): Lab {
  return {
    id: 'test-veth',
    title: 'Lab kiểm tra',
    module: 1,
    competencies: ['net.1.ip'],
    kind: 'guided',
    level: 1,
    minutes: 10,
    env: 'sandbox',
    objectives: ['Test'],
    topology: {
      nodes: ['client', 'server'],
      links: [{ a: 'client:eth0', b: 'server:eth0' }],
      addresses: {
        'client:eth0': ['10.0.0.1/24'],
        'server:eth0': ['10.0.0.2/24'],
      },
      routes: {
        client: [{ to: 'default', via: '10.0.0.2' }],
      },
    },
    setup: {
      steps: [
        { node: 'server', file: 'hello.txt', content: 'hi\n' },
        { node: 'server', argv: ['/usr/bin/true'] },
      ],
    },
    checks: [
      {
        id: 'ping',
        description: 'ping server',
        type: 'reachable',
        from: 'client',
        to: '10.0.0.2',
        proto: 'icmp',
        expect: 'reachable',
        weight: 1,
        timeoutMs: 3000,
        retryMs: 10000,
      },
    ],
    hints: ['h1', 'h2', 'h3'],
    ...overrides,
  };
}

describe('env/sandbox', () => {
  let calls: RecordedCall[];

  beforeEach(() => {
    calls = [];
  });

  afterEach(() => {
    resetDockerRunner();
  });

  function installFakeDocker(handler?: (args: string[], input?: string) => { stdout?: string; stderr?: string; exitCode?: number }) {
    const runner: DockerRunner = async (cmd, args, opts) => {
      calls.push({ cmd, args, input: opts?.input });
      if (args[2] === 'container' && args[3] === 'inspect' && args.includes('{{json .NetworkSettings.Networks}}')) {
        return {
          stdout: JSON.stringify({
            'net-dojo-net': { MacAddress: '02:42:0a:c8:00:02', IPAddress: '10.200.0.2' },
          }),
          stderr: '',
          exitCode: 0,
        };
      }
      const res = handler?.(args, opts?.input);
      const exitCode = res?.exitCode ?? 0;
      if (exitCode !== 0) {
        throw new ProcessError(`docker exited with code ${exitCode}`, exitCode, res?.stdout ?? '', res?.stderr ?? '');
      }
      return { stdout: res?.stdout ?? '', stderr: res?.stderr ?? '', exitCode: 0 };
    };
    setDockerRunner(runner);
  }

  describe('buildSandboxRunArgs', () => {
    it('builds exact AC6/D9/D12 docker run flags with no host mounts or network host', () => {
      const args = buildSandboxRunArgs('net-dojo-sandbox', 'net-dojo-net', 'net-dojo-sandbox:abc');
      expect(args).toContain('--read-only');
      expect(args).toContain('--init');
      expect(args).toContain('--network');
      expect(args[args.indexOf('--network') + 1]).toBe('net-dojo-net');
      expect(args).not.toContain('host');
      expect(args).not.toContain('--privileged');
      expect(args).not.toContain('-v');
      expect(args).not.toContain('--mount');

      for (const p of SANDBOX_TMPFS_PATHS) {
        expect(args).toContain(`${p}:rw,noexec,nosuid,nodev`);
      }
      expect(args[args.indexOf('--cap-drop') + 1]).toBe('ALL');
      for (const cap of SANDBOX_CAP_ADD) {
        const idx = args.indexOf(cap);
        expect(idx).toBeGreaterThan(0);
        expect(args[idx - 1]).toBe('--cap-add');
      }
      expect(args).toContain('no-new-privileges');
      expect(args).toContain('apparmor=unconfined');
      expect(args).toContain('net-dojo.managed=true');
      const pullIdx = args.indexOf('--pull');
      expect(pullIdx).toBeGreaterThan(-1);
      expect(args[pullIdx + 1]).toBe('never');
      expect(args[args.length - 1]).toBe('net-dojo-sandbox:abc');
    });
  });

  describe('readSandboxImageTag (F2)', () => {
    const origDataDir = process.env.NET_DOJO_DATA_DIR;
    let tmpDir: string;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-tag-'));
      process.env.NET_DOJO_DATA_DIR = tmpDir;
    });

    afterEach(() => {
      if (origDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
      else process.env.NET_DOJO_DATA_DIR = origDataDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('accepts valid tag and rejects malformed tag', () => {
      fs.writeFileSync(path.join(tmpDir, 'sandbox-image.tag'), 'net-dojo-sandbox:0123456789abcdef\n');
      expect(readSandboxImageTag()).toBe('net-dojo-sandbox:0123456789abcdef');

      fs.writeFileSync(path.join(tmpDir, 'sandbox-image.tag'), 'evil/image:latest\n');
      expect(() => readSandboxImageTag()).toThrow(/Invalid sandbox image tag/);
    });
  });

  describe('startSandbox', () => {
    it('creates internal network, starts container, builds topology and never uses ip netns exec', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          return { exitCode: 1, stderr: 'No such container: net-dojo-sandbox' };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          return { exitCode: 1, stderr: 'No such network: net-dojo-net' };
        }
        return { exitCode: 0 };
      });

      await startSandbox(makeSampleLab(), { imageTag: 'net-dojo-sandbox:test' });

      const netCreate = calls.find((c) => c.args.includes('network') && c.args.includes('create'));
      expect(netCreate?.args).toEqual(['--context', 'default', 'network', 'create', '--internal', 'net-dojo-net']);

      const dockerRun = calls.find((c) => c.args[2] === 'run');
      expect(dockerRun).toBeDefined();
      expect(dockerRun?.args).toContain('--read-only');
      expect(dockerRun?.args).toContain('net-dojo-sandbox:test');

      // Check all exec calls: never ip netns exec, never /etc/netns
      const execCalls = calls.filter((c) => c.args[2] === 'exec');
      for (const c of execCalls) {
        const joined = c.args.join(' ');
        expect(joined).not.toMatch(/\bip\s+netns\s+exec\b/);
        expect(joined).not.toContain('/etc/netns');
      }

      // Root ip -batch - creates netns and veth directly into target namespaces with explicit keywords
      const rootBatch = execCalls.find((c) => c.args.includes('/usr/sbin/ip') && c.args.includes('-batch'));
      expect(rootBatch?.input).toContain('netns add client\n');
      expect(rootBatch?.input).toContain('netns add server\n');
      expect(rootBatch?.input).toContain('link add name eth0 netns client type veth peer name eth0 netns server\n');

      // ip_forward=0 and setup steps go through /usr/local/bin/node-shell
      const sysctlCalls = execCalls.filter(
        (c) => c.args.includes('/usr/local/bin/node-shell') && c.args.includes('/usr/sbin/sysctl'),
      );
      expect(sysctlCalls).toHaveLength(2);
      expect(sysctlCalls[0]?.args).toContain('net.ipv4.ip_forward=0');

      const fileStepCall = execCalls.find(
        (c) => c.args.includes('/usr/local/bin/node-shell') && c.args.includes('/usr/bin/tee'),
      );
      expect(fileStepCall?.args).toContain('/srv/lab/server/hello.txt');
      expect(fileStepCall?.args).not.toContain('--sysadmin');
      expect(fileStepCall?.input).toBe('hi\n');
    });

    it('never passes --sysadmin to node-shell for setup or runSteps', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          return { exitCode: 1, stderr: 'No such container' };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          return { exitCode: 0, stdout: 'net-dojo-net\ttrue\n' };
        }
        return { exitCode: 0 };
      });

      const mod2Lab = makeSampleLab({
        module: 2,
        setup: {
          steps: [
            { node: 'client', file: 'note.txt', content: 'ok\n' },
            { node: 'client', argv: ['/usr/sbin/ip', 'link', 'set', 'lo', 'up'] },
          ],
        },
      });
      await startSandbox(mod2Lab, { imageTag: 'net-dojo-sandbox:test' });

      const execCalls = calls.filter((c) => c.args[2] === 'exec');
      for (const call of execCalls) {
        expect(call.args).not.toContain('--sysadmin');
      }

      calls = [];
      await runSteps('net-dojo-sandbox', [
        { node: 'client', argv: ['/usr/bin/true'] },
        { node: 'client', argv: ['/usr/bin/true'], timeoutSec: 45 },
      ]);
      expect(calls[0]?.args.slice(4)).toEqual([
        '/usr/local/bin/node-shell',
        'client',
        '/usr/bin/timeout',
        '-k',
        '5',
        '30',
        '/usr/bin/true',
      ]);
      expect(calls[1]?.args.slice(4)).toEqual([
        '/usr/local/bin/node-shell',
        'client',
        '/usr/bin/timeout',
        '-k',
        '5',
        '45',
        '/usr/bin/true',
      ]);
    });

    it('puts bridges in sw-<bridge> namespace', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          return { exitCode: 1, stderr: 'No such container' };
        }
        return { exitCode: 0, stdout: 'net-dojo-net\n' };
      });

      const bridgeLab = makeSampleLab({
        topology: {
          nodes: ['n1', 'n2', 'n3'],
          links: [{ bridge: 'br0', members: ['n1:eth0', 'n2:eth0', 'n3:eth0'] }],
          addresses: {
            'n1:eth0': ['10.1.0.1/24'],
            'n2:eth0': ['10.1.0.2/24'],
            'n3:eth0': ['10.1.0.3/24'],
          },
          routes: {},
        },
        setup: { steps: [] },
      });

      await startSandbox(bridgeLab, { imageTag: 'net-dojo-sandbox:test' });

      const execCalls = calls.filter((c) => c.args[2] === 'exec');
      const rootBatch = execCalls.find(
        (c) => c.args.includes('/usr/sbin/ip') && c.args.includes('-batch') && !c.args.includes('-n'),
      );
      expect(rootBatch?.input).toContain('netns add sw-br0\n');
      expect(rootBatch?.input).toContain('link add name eth0 netns n1 type veth peer name p_0 netns sw-br0\n');

      const brBatch = execCalls.find((c) => c.args.includes('sw-br0'));
      expect(brBatch?.input).toContain('link add name br0 type bridge\n');
      expect(brBatch?.input).toContain('link set dev p_0 master br0\n');
    });

    it('recreates existing network if it is not internal (F1)', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          return { exitCode: 1, stderr: 'No such container' };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          if (args.includes('{{.Name}}')) {
            return { exitCode: 0, stdout: 'net-dojo-net\n' };
          }
          return { exitCode: 0, stdout: 'net-dojo-net\tfalse\n' };
        }
        return { exitCode: 0 };
      });

      await startSandbox(makeSampleLab(), { imageTag: 'net-dojo-sandbox:test' });
      expect(calls.some((c) => c.args.slice(2, 5).join(' ') === 'network rm net-dojo-net')).toBe(true);
      expect(calls.some((c) => c.args.slice(2, 6).join(' ') === 'network create --internal net-dojo-net')).toBe(true);
    });

    it('supports an interface named type and a bridge named p0 (F4, F5)', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          return { exitCode: 1, stderr: 'No such container' };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          return { exitCode: 0, stdout: 'net-dojo-net\ttrue\n' };
        }
        return { exitCode: 0 };
      });

      const trickyLab = makeSampleLab({
        topology: {
          nodes: ['n1', 'n2'],
          links: [{ bridge: 'p0', members: ['n1:type', 'n2:eth0'] }],
          addresses: { 'n1:type': ['10.1.0.1/24'], 'n2:eth0': ['10.1.0.2/24'] },
          routes: {},
        },
        setup: { steps: [] },
      });

      await startSandbox(trickyLab, { imageTag: 'net-dojo-sandbox:test' });
      const execCalls = calls.filter((c) => c.args[2] === 'exec');
      const rootBatch = execCalls.find(
        (c) => c.args.includes('/usr/sbin/ip') && c.args.includes('-batch') && !c.args.includes('-n'),
      );
      expect(rootBatch?.input).toContain('link add name type netns n1 type veth peer name p_0 netns sw-p0\n');
      const n1Batch = execCalls.find((c) => c.args.includes('-n') && c.args.includes('n1'));
      expect(n1Batch?.input).toContain('link set dev type up\n');
      expect(n1Batch?.input).toContain('addr add 10.1.0.1/24 dev type\n');
    });

    it('removes container if buildTopology fails (B1)', async () => {
      let inspectCount = 0;
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          inspectCount++;
          // Absent before run, present when cleanup runs after buildTopology fails
          return inspectCount === 1
            ? { exitCode: 1, stderr: 'No such container' }
            : { exitCode: 0, stdout: '/net-dojo-sandbox true\n' };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          return { exitCode: 0, stdout: 'net-dojo-net\ttrue\n' };
        }
        if (args[2] === 'exec' && args.includes('/usr/sbin/ip') && args.includes('-batch')) {
          return { exitCode: 2, stderr: 'RTNETLINK answers: Network is unreachable' };
        }
        return { exitCode: 0 };
      });

      await expect(startSandbox(makeSampleLab(), { imageTag: 'net-dojo-sandbox:test' })).rejects.toThrow();
      const rmCalls = calls.filter((c) => c.args.slice(2, 6).join(' ') === 'container rm --force net-dojo-sandbox');
      expect(rmCalls.length).toBe(1);
    });

    it('rejects node names starting with sw- or invalid names', async () => {
      installFakeDocker();
      const badLab = makeSampleLab();
      badLab.topology = {
        nodes: ['sw-br0'],
        links: [],
        addresses: {},
        routes: {},
      };
      await expect(startSandbox(badLab, { imageTag: 'net-dojo-sandbox:test' })).rejects.toThrow(/sw-/);
      expect(calls.some((c) => c.args[2] === 'run')).toBe(false);
    });

    it('rejects foreign container or network names', async () => {
      installFakeDocker();
      await expect(
        startSandbox(makeSampleLab(), { containerName: 'kube-dojo-decoy', imageTag: 'net-dojo-sandbox:test' }),
      ).rejects.toThrow(ForeignNameError);
      await expect(
        startSandbox(makeSampleLab(), { networkName: 'bridge', imageTag: 'net-dojo-sandbox:test' }),
      ).rejects.toThrow(ForeignNameError);
    });

    it('cleans up container if docker run fails', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          return { exitCode: 0, stdout: '/net-dojo-sandbox false\n' };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          return { exitCode: 0, stdout: 'net-dojo-net\n' };
        }
        if (args[2] === 'run') {
          return { exitCode: 125, stderr: 'run failed' };
        }
        return { exitCode: 0 };
      });

      await expect(startSandbox(makeSampleLab(), { imageTag: 'net-dojo-sandbox:test' })).rejects.toThrow();
      const rmCalls = calls.filter((c) => c.args[2] === 'container' && c.args[3] === 'rm');
      expect(rmCalls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('deleteSandbox and sandboxState', () => {
    it('deletes exact container and network without calling prune', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'container' && args[3] === 'inspect') {
          return { exitCode: 0, stdout: '/net-dojo-sandbox true\n' };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          return { exitCode: 0, stdout: 'net-dojo-net\n' };
        }
        return { exitCode: 0 };
      });

      await deleteSandbox();
      expect(calls.some((c) => c.args.includes('prune'))).toBe(false);
      expect(calls.some((c) => c.args.slice(2, 6).join(' ') === 'container rm --force net-dojo-sandbox')).toBe(true);
      expect(calls.some((c) => c.args.slice(2, 5).join(' ') === 'network rm net-dojo-net')).toBe(true);
    });

    it('reports running, stopped, and absent states accurately', async () => {
      installFakeDocker(() => ({
        exitCode: 0,
        stdout: '/net-dojo-sandbox\ttrue\tnet-dojo-sandbox:abc\t2026-12-15T10:00:00Z\n',
      }));
      expect(await sandboxState()).toEqual({
        state: 'running',
        imageTag: 'net-dojo-sandbox:abc',
        startedAt: '2026-12-15T10:00:00Z',
      });

      installFakeDocker(() => ({
        exitCode: 0,
        stdout: '/net-dojo-sandbox\tfalse\tnet-dojo-sandbox:abc\t0001-01-01T00:00:00Z\n',
      }));
      expect(await sandboxState()).toEqual({
        state: 'stopped',
        imageTag: 'net-dojo-sandbox:abc',
        startedAt: null,
      });

      installFakeDocker(() => ({ exitCode: 1, stderr: 'No such container: net-dojo-sandbox' }));
      expect(await sandboxState()).toEqual({
        state: 'absent',
        imageTag: null,
        startedAt: null,
      });
    });
  });

  describe('/api/env routes', () => {
    it('GET /api/env returns sandbox state and absent for dind/k8s', async () => {
      // The kind binary may exist in .data/bin on a developer machine; pin it absent so
      // the k8s state does not depend on local tools.
      setKindRunner({ toolBinaryAbsent: () => true });
      installFakeDocker(() => ({
        exitCode: 0,
        stdout: '/net-dojo-sandbox\ttrue\tnet-dojo-sandbox:abc\t2026-12-15T10:00:00Z\n',
      }));
      const server = buildServer({ logger: false });
      try {
        const res = await injectLocal(server, { method: 'GET', url: '/api/env' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({
          sandbox: {
            state: 'running',
            imageTag: 'net-dojo-sandbox:abc',
            startedAt: '2026-12-15T10:00:00Z',
          },
          dind: { state: 'absent', imageTag: null, startedAt: null },
          k8s: { state: 'absent', imageTag: null, startedAt: null },
        });
      } finally {
        await server.close();
        resetKindRunner();
      }
    });

    it('DELETE /api/env/sandbox deletes sandbox and rejects invalid env names', async () => {
      installFakeDocker((args) => {
        if (args[2] === 'network') return { exitCode: 1, stderr: 'No such network' };
        return { exitCode: 1, stderr: 'No such container' };
      });
      const server = buildServer({ logger: false });
      try {
        const okRes = await injectLocal(server, { method: 'DELETE', url: '/api/env/sandbox' });
        expect(okRes.statusCode).toBe(200);
        expect(okRes.json()).toEqual({ ok: true, env: 'sandbox' });

        const badRes = await injectLocal(server, { method: 'DELETE', url: '/api/env/invalid' });
        expect(badRes.statusCode).toBe(400);
        expect(badRes.json().error.code).toBe('VALIDATION_FAILED');
      } finally {
        await server.close();
      }
    });
  });

  describe('resolveSandboxName (AC5)', () => {
    it('returns the real default when unset and accepts valid net-dojo-test-* overrides', () => {
      expect(resolveSandboxName('NET_DOJO_SANDBOX_CONTAINER', 'net-dojo-sandbox', undefined)).toBe('net-dojo-sandbox');
      expect(resolveSandboxName('NET_DOJO_SANDBOX_NETWORK', 'net-dojo-net', undefined)).toBe('net-dojo-net');
      expect(resolveSandboxName('NET_DOJO_SANDBOX_CONTAINER', 'net-dojo-sandbox', 'net-dojo-test-term-abc123')).toBe(
        'net-dojo-test-term-abc123',
      );
      expect(resolveSandboxName('NET_DOJO_SANDBOX_NETWORK', 'net-dojo-net', 'net-dojo-test-net-01')).toBe(
        'net-dojo-test-net-01',
      );
    });

    it.each([
      '',
      'net-dojo-sandbox',
      'net-dojo-net',
      'net-dojo-test-',
      'net-dojo-test-UPPER',
      'other-container',
      `net-dojo-test-${'a'.repeat(42)}`,
    ])('refuses invalid override %j', (bad) => {
      expect(() => resolveSandboxName('NET_DOJO_SANDBOX_CONTAINER', 'net-dojo-sandbox', bad)).toThrow(
        /Invalid NET_DOJO_SANDBOX_CONTAINER/,
      );
    });
  });
});
