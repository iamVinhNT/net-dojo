import { randomBytes } from 'node:crypto';
import { describe, it, expect, afterEach } from 'vitest';
import type { Lab } from '@net-dojo/shared';
import {
  SANDBOX_CAP_ADD,
  SANDBOX_TMPFS_PATHS,
  deleteSandbox,
  sandboxState,
  startSandbox,
} from '../../apps/api/src/env/sandbox.js';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

function makeTargets() {
  const hex = randomBytes(3).toString('hex');
  return {
    containerName: `net-dojo-test-env-${hex}`,
    networkName: `net-dojo-test-net-${hex}`,
    imageTag: sandboxImage(),
  };
}

function makeLab(id: string, topology: Lab['topology'], setup: Lab['setup'] = { steps: [] }): Lab {
  return {
    id,
    title: `Test ${id}`,
    module: 1,
    competencies: ['net.1.test'],
    kind: 'guided',
    level: 1,
    minutes: 5,
    env: 'sandbox',
    learner: { sysAdmin: false },
    objectives: ['Verify topology'],
    topology,
    setup,
    checks: [
      {
        id: 'chk',
        description: 'check',
        type: 'exec-output',
        node: topology!.nodes[0]!,
        argv: ['/usr/bin/true'],
        equals: '',
        weight: 1,
        timeoutMs: 3000,
        retryMs: 0,
      },
    ],
    hints: ['h1', 'h2', 'h3'],
  };
}

interface IpAddrEntry {
  ifname: string;
  addr_info?: Array<{ local: string; prefixlen: number }>;
}

interface IpRouteEntry {
  dst: string;
  gateway?: string;
  dev?: string;
}

describe.skipIf(skipDocker)('sandbox-env integration (AC1, AC2, AC5, AC6, AC7)', () => {
  const cleanupTargets: Array<{ containerName: string; networkName: string }> = [];

  afterEach(async () => {
    while (cleanupTargets.length > 0) {
      const t = cleanupTargets.pop()!;
      await deleteSandbox(t).catch(() => {});
    }
  });

  it('builds a two-node veth pair under 10s and matches AC6 docker inspect', async () => {
    const targets = makeTargets();
    cleanupTargets.push(targets);

    const lab = makeLab(
      'test-veth-pair',
      {
        nodes: ['client', 'server'],
        links: [{ a: 'client:eth0', b: 'server:eth0' }],
        addresses: {
          'client:eth0': ['10.10.1.1/24'],
          'server:eth0': ['10.10.1.2/24'],
        },
        routes: {},
      },
      {
        steps: [
          { node: 'server', file: 'banner.txt', content: 'net-dojo-ok\n' },
        ],
      },
    );

    const t0 = performance.now();
    await startSandbox(lab, targets);
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(10_000);

    // State is running and network is internal (F1)
    const state = await sandboxState(targets);
    expect(state.state).toBe('running');
    expect(state.imageTag).toBe(targets.imageTag);
    expect(state.startedAt).toBeTruthy();

    const netInspectRes = await run('docker', ['network', 'inspect', '--format', '{{.Internal}}', targets.networkName]);
    expect(netInspectRes.code, netInspectRes.stderr).toBe(0);
    expect(netInspectRes.stdout.trim()).toBe('true');

    // Verify docker inspect matches AC6
    const inspectRes = await run('docker', ['inspect', targets.containerName]);
    expect(inspectRes.code, inspectRes.stderr).toBe(0);
    const inspected = JSON.parse(inspectRes.stdout)[0];
    expect(inspected.HostConfig.ReadonlyRootfs).toBe(true);
    expect(inspected.HostConfig.Privileged).toBe(false);
    expect(inspected.Mounts).toEqual([]);
    expect(inspected.HostConfig.NetworkMode).toBe(targets.networkName);
    expect(inspected.HostConfig.CapDrop).toEqual(['ALL']);
    expect([...inspected.HostConfig.CapAdd].sort()).toEqual(
      SANDBOX_CAP_ADD.map((c) => `CAP_${c}`).sort(),
    );
    expect(inspected.HostConfig.SecurityOpt).toContain('no-new-privileges');
    expect(inspected.HostConfig.SecurityOpt).toContain('apparmor=unconfined');
    for (const p of SANDBOX_TMPFS_PATHS) {
      expect(inspected.HostConfig.Tmpfs[p]).toBe('rw,noexec,nosuid,nodev');
    }

    // Verify ip -j addr and ip_forward=0 on both nodes
    for (const [node, expectedIp] of [
      ['client', '10.10.1.1'],
      ['server', '10.10.1.2'],
    ] as const) {
      const addrRes = await run('docker', [
        'exec',
        targets.containerName,
        '/usr/sbin/ip',
        '-n',
        node,
        '-j',
        'addr',
      ]);
      expect(addrRes.code, addrRes.stderr).toBe(0);
      const ifaces = JSON.parse(addrRes.stdout) as IpAddrEntry[];
      const eth0 = ifaces.find((i) => i.ifname === 'eth0');
      expect(eth0?.addr_info?.some((a) => a.local === expectedIp && a.prefixlen === 24)).toBe(true);

      const fwdRes = await run('docker', [
        'exec',
        targets.containerName,
        '/usr/local/bin/node-shell',
        node,
        '/usr/sbin/sysctl',
        '-n',
        'net.ipv4.ip_forward',
      ]);
      expect(fwdRes.stdout.trim()).toBe('0');
    }

    // Verify file step wrote /srv/lab/server/banner.txt
    const fileRes = await run('docker', [
      'exec',
      targets.containerName,
      '/usr/local/bin/node-shell',
      'server',
      '/usr/bin/cat',
      '/srv/lab/server/banner.txt',
    ]);
    expect(fileRes.stdout).toBe('net-dojo-ok\n');

    // Delete cleans up both container and network
    await deleteSandbox(targets);
    expect((await sandboxState(targets)).state).toBe('absent');
  }, 30_000);

  it('builds client-router-server topology with routes under 10s', async () => {
    const targets = makeTargets();
    cleanupTargets.push(targets);

    const lab = makeLab('test-router', {
      nodes: ['client', 'router', 'server'],
      links: [
        { a: 'client:eth0', b: 'router:eth0' },
        { a: 'router:eth1', b: 'server:eth0' },
      ],
      addresses: {
        'client:eth0': ['10.20.1.2/24'],
        'router:eth0': ['10.20.1.1/24'],
        'router:eth1': ['10.20.2.1/24'],
        'server:eth0': ['10.20.2.2/24'],
      },
      routes: {
        client: [{ to: 'default', via: '10.20.1.1' }],
        server: [{ to: 'default', via: '10.20.2.1' }],
      },
    });

    const t0 = performance.now();
    await startSandbox(lab, targets);
    expect(performance.now() - t0).toBeLessThan(10_000);

    for (const [node, gw] of [
      ['client', '10.20.1.1'],
      ['server', '10.20.2.1'],
    ] as const) {
      const routeRes = await run('docker', [
        'exec',
        targets.containerName,
        '/usr/sbin/ip',
        '-n',
        node,
        '-j',
        'route',
      ]);
      expect(routeRes.code, routeRes.stderr).toBe(0);
      const routes = JSON.parse(routeRes.stdout) as IpRouteEntry[];
      expect(routes.some((r) => r.dst === 'default' && r.gateway === gw)).toBe(true);
    }

    // All three nodes start with ip_forward=0
    for (const node of ['client', 'router', 'server']) {
      const fwdRes = await run('docker', [
        'exec',
        targets.containerName,
        '/usr/local/bin/node-shell',
        node,
        '/usr/sbin/sysctl',
        '-n',
        'net.ipv4.ip_forward',
      ]);
      expect(fwdRes.stdout.trim()).toBe('0');
    }
  }, 30_000);

  it('builds a bridge topology with three members in sw-<bridge> (including bridge named p0) under 10s', async () => {
    const targets = makeTargets();
    cleanupTargets.push(targets);

    const lab = makeLab('test-bridge', {
      nodes: ['n1', 'n2', 'n3'],
      links: [{ bridge: 'p0', members: ['n1:eth0', 'n2:eth0', 'n3:eth0'] }],
      addresses: {
        'n1:eth0': ['10.30.1.1/24'],
        'n2:eth0': ['10.30.1.2/24'],
        'n3:eth0': ['10.30.1.3/24'],
      },
      routes: {},
    });

    const t0 = performance.now();
    await startSandbox(lab, targets);
    expect(performance.now() - t0).toBeLessThan(10_000);

    for (const [node, ip] of [
      ['n1', '10.30.1.1'],
      ['n2', '10.30.1.2'],
      ['n3', '10.30.1.3'],
    ] as const) {
      const addrRes = await run('docker', [
        'exec',
        targets.containerName,
        '/usr/sbin/ip',
        '-n',
        node,
        '-j',
        'addr',
      ]);
      const ifaces = JSON.parse(addrRes.stdout) as IpAddrEntry[];
      expect(ifaces.some((i) => i.ifname === 'eth0' && i.addr_info?.some((a) => a.local === ip))).toBe(true);
    }

    // Bridge connectivity works across members
    const pingRes = await run('docker', [
      'exec',
      targets.containerName,
      '/usr/local/bin/node-shell',
      'n1',
      '/bin/ping',
      '-c1',
      '-W2',
      '10.30.1.3',
    ]);
    expect(pingRes.code, pingRes.stderr).toBe(0);
  }, 30_000);
});
