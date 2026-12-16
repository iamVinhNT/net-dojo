import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  LAB_ERROR_CODES,
  TopologyResponse,
  type Topology,
} from '@net-dojo/shared';
import { ProcessError, resetDockerRunner, setDockerRunner } from '../src/docker/index.js';
import { clearLabCache, reloadLabs } from '../src/labs/loader/index.js';
import {
  LabRuntime,
  clearSandboxLock,
  resetLabRuntime,
  setLabRuntime,
  withSandboxLock,
} from '../src/labs/runtime/index.js';
import {
  TopologyReadError,
  isIPv6LinkLocal,
  parseIpAddrJson,
  parseIpRoutesJson,
  readLiveTopology,
  readNodeState,
} from '../src/labs/topology/index.js';
import { ProgressStore } from '../src/progress/index.js';
import { buildServer } from '../src/server/index.js';
import { injectLocal } from './helpers/inject.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, 'fixtures/labs');

const SAMPLE_ADDR_JSON = JSON.stringify([
  {
    ifindex: 1,
    ifname: 'lo',
    flags: ['LOOPBACK', 'UP', 'LOWER_UP'],
    operstate: 'UNKNOWN',
    addr_info: [
      { family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' },
      { family: 'inet6', local: '::1', prefixlen: 128, scope: 'host' },
    ],
  },
  {
    ifindex: 2,
    ifname: 'eth0',
    flags: ['BROADCAST', 'MULTICAST', 'UP', 'LOWER_UP'],
    operstate: 'UP',
    addr_info: [
      { family: 'inet', local: '10.10.1.2', prefixlen: 24, scope: 'global' },
      { family: 'inet6', local: '2001:db8:1::2', prefixlen: 64, scope: 'global' },
      { family: 'inet6', local: 'fe80::1234:56ff:fe78:9abc', prefixlen: 64, scope: 'link' },
      { family: 'inet6', local: 'febf::1', prefixlen: 64, scope: 'link' },
    ],
  },
  {
    ifindex: 3,
    ifname: 'eth1',
    flags: ['BROADCAST', 'MULTICAST'],
    operstate: 'DOWN',
    addr_info: [],
  },
  {
    ifindex: 4,
    ifname: 'br0',
    flags: ['BROADCAST', 'MULTICAST', 'UP'],
    operstate: 'UNKNOWN',
    addr_info: [{ family: 'inet', local: '10.10.9.1', prefixlen: 24 }],
  },
  {
    ifindex: 5,
    ifname: 'eth2',
    flags: ['BROADCAST', 'MULTICAST', 'NO-CARRIER', 'UP'],
    operstate: 'LOWERLAYERDOWN',
    addr_info: [],
  },
]);

const SAMPLE_V4_ROUTES_JSON = JSON.stringify([
  { dst: 'default', gateway: '10.10.1.1', dev: 'eth0', flags: [] },
  { dst: '10.10.1.0/24', dev: 'eth0', protocol: 'kernel', scope: 'link', prefsrc: '10.10.1.2' },
  { type: 'multicast', dst: '224.0.0.0/4', dev: 'eth0' },
]);

const SAMPLE_V6_ROUTES_JSON = JSON.stringify([
  { dst: '2001:db8:1::/64', dev: 'eth0', protocol: 'kernel', metric: 256 },
  { dst: '2001:db8:2::/64', gateway: '2001:db8:1::1', dev: 'eth0', metric: 1024 },
  { dst: 'fe80::/64', dev: 'eth0', protocol: 'kernel', metric: 256 },
  { type: 'multicast', dst: 'ff00::/8', dev: 'eth0', protocol: 'kernel', metric: 256 },
]);

describe('topology mapping and parser', () => {
  it('detects IPv6 link-local addresses across fe80::/10', () => {
    expect(isIPv6LinkLocal('fe80::1')).toBe(true);
    expect(isIPv6LinkLocal('FE80::1234%eth0')).toBe(true);
    expect(isIPv6LinkLocal('febf::1')).toBe(true);
    expect(isIPv6LinkLocal('fec0::1')).toBe(false);
    expect(isIPv6LinkLocal('fe7f::1')).toBe(false);
    expect(isIPv6LinkLocal('2001:db8::1')).toBe(false);
    expect(isIPv6LinkLocal('10.10.1.2')).toBe(false);
  });

  it('maps interfaces: skips lo and fe80::/10, derives up from operstate/flags', () => {
    const interfaces = parseIpAddrJson(SAMPLE_ADDR_JSON);
    expect(interfaces).toEqual([
      {
        name: 'eth0',
        up: true,
        addresses: ['10.10.1.2/24', '2001:db8:1::2/64'],
      },
      {
        name: 'eth1',
        up: false,
        addresses: [],
      },
      {
        name: 'br0',
        up: true,
        addresses: ['10.10.9.1/24'],
      },
      {
        name: 'eth2',
        up: false,
        addresses: [],
      },
    ]);
  });

  it('maps routes: keeps default and IPv6 routes, skips fe80::/10 and multicast', () => {
    const routes = parseIpRoutesJson(SAMPLE_V4_ROUTES_JSON, SAMPLE_V6_ROUTES_JSON);
    expect(routes).toEqual([
      { to: 'default', via: '10.10.1.1', dev: 'eth0' },
      { to: '10.10.1.0/24', dev: 'eth0' },
      { to: '2001:db8:1::/64', dev: 'eth0' },
      { to: '2001:db8:2::/64', via: '2001:db8:1::1', dev: 'eth0' },
    ]);
  });

  it('skips ff00::/8 multicast routes but keeps unicast ff::/64 (00ff::)', () => {
    const v6 = JSON.stringify([
      { dst: 'ff02::/16', dev: 'eth0' },
      { dst: 'ff::/64', dev: 'eth0' },
    ]);
    expect(parseIpRoutesJson('[]', v6)).toEqual([{ to: 'ff::/64', dev: 'eth0' }]);
  });

  it('rejects sw-* node names in readNodeState', async () => {
    await expect(
      readNodeState('sw-br0', {
        exec: async () => {
          throw new Error('should not execute');
        },
      }),
    ).rejects.toThrow(/sw-/);
  });

  it('throws generic TopologyReadError on malformed or unexpected ip JSON', () => {
    expect(() => parseIpAddrJson('not-json-SECRET_TOKEN')).toThrow(TopologyReadError);
    expect(() => parseIpAddrJson('{"not":"an-array"}')).toThrow(TopologyReadError);
    expect(() => parseIpAddrJson('[{"ifname": 123}]')).toThrow(TopologyReadError);
    expect(() => parseIpRoutesJson('[]', 'broken-json')).toThrow(TopologyReadError);
    expect(() => parseIpRoutesJson('[{"dst": 42}]', '[]')).toThrow(TopologyReadError);

    try {
      parseIpAddrJson('RAW_CONTAINER_LEAK');
    } catch (err) {
      expect(err).toBeInstanceOf(TopologyReadError);
      expect((err as Error).message).not.toContain('RAW_CONTAINER_LEAK');
    }
  });

  it('reads declared nodes using fixed /usr/sbin/ip -n <node> -j argv and never ip netns exec', async () => {
    const calls: string[][] = [];
    const topology: Topology = {
      nodes: ['client', 'server'],
      links: [{ a: 'client:eth0', b: 'server:eth0' }],
      addresses: { 'client:eth0': ['10.10.1.2/24'], 'server:eth0': ['10.10.2.2/24'] },
      routes: {},
    };

    const live = await readLiveTopology(topology, {
      exec: async (_container, argv) => {
        calls.push(argv);
        expect(argv[0]).toBe('/usr/sbin/ip');
        expect(argv).not.toContain('netns');
        expect(argv).not.toContain('exec');
        if (argv.includes('addr')) {
          return { exitCode: 0, stdout: SAMPLE_ADDR_JSON, stderr: '' };
        }
        return { exitCode: 0, stdout: '[]', stderr: '' };
      },
    });

    expect(live).toHaveLength(2);
    expect(live.map((n) => n.node)).toEqual(['client', 'server']);
    expect(calls).toEqual([
      ['/usr/sbin/ip', '-n', 'client', '-j', 'addr', 'show'],
      ['/usr/sbin/ip', '-n', 'client', '-j', 'route', 'show'],
      ['/usr/sbin/ip', '-n', 'client', '-j', '-6', 'route', 'show'],
      ['/usr/sbin/ip', '-n', 'server', '-j', 'addr', 'show'],
      ['/usr/sbin/ip', '-n', 'server', '-j', 'route', 'show'],
      ['/usr/sbin/ip', '-n', 'server', '-j', '-6', 'route', 'show'],
    ]);
  });
});

describe('GET /api/labs/:id/topology route', () => {
  let prevDataDir: string | undefined;
  let tempDataDir: string;

  beforeEach(() => {
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-topology-test-'));
    process.env.NET_DOJO_DATA_DIR = tempDataDir;
    reloadLabs(FIXTURES_DIR);
  });

  afterEach(() => {
    resetDockerRunner();
    clearSandboxLock();
    resetLabRuntime();
    clearLabCache();
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  async function startFixtureLab(): Promise<void> {
    const runtime = new LabRuntime({
      progress: new ProgressStore(path.join(tempDataDir, 'progress.json')),
      sandbox: {
        containerName: 'net-dojo-sandbox',
        startSandbox: async () => {},
      },
    });
    setLabRuntime(runtime);
    await runtime.startLab('fixture-gateway');
  }

  it('returns 400 on invalid lab id', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/INVALID_ID!/topology');

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('returns 404 LAB_NOT_FOUND on unknown lab id', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/does-not-exist/topology');

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error.code).toBe(LAB_ERROR_CODES.LAB_NOT_FOUND);
  });

  it('returns 409 LAB_NOT_STARTED when no lab is active', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/fixture-gateway/topology');

    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error.code).toBe(LAB_ERROR_CODES.LAB_NOT_STARTED);
  });

  it('returns declared + live topology matching TopologyResponse without taking sandbox lock', async () => {
    await startFixtureLab();
    setDockerRunner(async (_cmd, args) => {
      if (args.includes('addr')) {
        return { exitCode: 0, stdout: SAMPLE_ADDR_JSON, stderr: '' };
      }
      if (args.includes('-6')) {
        return { exitCode: 0, stdout: SAMPLE_V6_ROUTES_JSON, stderr: '' };
      }
      return { exitCode: 0, stdout: SAMPLE_V4_ROUTES_JSON, stderr: '' };
    });

    const server = buildServer({ port: 4100 });
    // Even while another operation holds the sandbox lock, read-only topology still runs
    const res = await withSandboxLock(() => injectLocal(server, '/api/labs/fixture-gateway/topology'));

    expect(res.statusCode).toBe(200);
    const parsed = TopologyResponse.parse(JSON.parse(res.body));
    expect(parsed.declared.nodes).toEqual(['client', 'router', 'server']);
    expect(parsed.live.map((n) => n.node)).toEqual(['client', 'router', 'server']);
    expect(parsed.live[0]?.interfaces[0]).toEqual({
      name: 'eth0',
      up: true,
      addresses: ['10.10.1.2/24', '2001:db8:1::2/64'],
    });
  });

  it('returns 409 LAB_BUSY when a node vanishes mid-read (e.g. Reset running)', async () => {
    await startFixtureLab();
    setDockerRunner(async () => {
      throw new ProcessError(
        'docker exec failed',
        1,
        '',
        'Cannot open network namespace "router": No such file or directory',
      );
    });

    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/fixture-gateway/topology');

    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error.code).toBe(LAB_ERROR_CODES.LAB_BUSY);
  });

  it('returns 500 with generic message when ip outputs malformed JSON', async () => {
    await startFixtureLab();
    setDockerRunner(async () => ({
      exitCode: 0,
      stdout: 'SECRET_RAW_CONTAINER_OUTPUT',
      stderr: '',
    }));

    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/fixture-gateway/topology');

    expect(res.statusCode).toBe(500);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(body.error.message).not.toContain('SECRET_RAW_CONTAINER_OUTPUT');
  });
});
