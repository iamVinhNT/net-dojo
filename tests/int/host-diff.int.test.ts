import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { describe, it, expect, afterEach } from 'vitest';
import type { Lab } from '@net-dojo/shared';
import { deleteSandbox, startSandbox } from '../../apps/api/src/env/sandbox.js';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

interface IpLinkEntry {
  ifname: string;
  master?: string;
}

interface IpAddrEntry {
  ifname: string;
  master?: string;
  addr_info?: Array<{ family: string; local: string; prefixlen: number; scope?: string }>;
}

interface IpRouteEntry {
  dst: string;
  gateway?: string;
  dev?: string;
  flags?: string[];
  [key: string]: unknown;
}

interface HostSnapshot {
  links: string[];
  addrs: Array<{
    ifname: string;
    addrs: Array<{ family: string; local: string; prefixlen: number; scope?: string }>;
  }>;
  routesV4: IpRouteEntry[];
  routesV6: IpRouteEntry[];
  resolvConf: string;
}

async function getTestBridgeNames(networkName: string | null): Promise<Set<string>> {
  const bridges = new Set<string>();
  if (networkName) {
    const res = await run('docker', ['network', 'inspect', '--format', '{{.Id}}', networkName]);
    if (res.code === 0 && res.stdout.trim()) {
      bridges.add(`br-${res.stdout.trim().slice(0, 12)}`);
    }
  }
  // Concurrent integration tests (e.g. sandbox-env) create net-dojo-test-* networks in parallel.
  const listRes = await run('docker', ['network', 'ls', '--filter', 'name=net-dojo-test', '--format', '{{.ID}}']);
  if (listRes.code === 0) {
    for (const id of listRes.stdout.trim().split('\n').filter(Boolean)) {
      bridges.add(`br-${id.slice(0, 12)}`);
    }
  }
  return bridges;
}

function normalizeRoute(r: IpRouteEntry): IpRouteEntry {
  if (r.dev === 'docker0' && Array.isArray(r.flags)) {
    return { ...r, flags: r.flags.filter((f) => f !== 'linkdown') };
  }
  return r;
}

async function takeHostSnapshot(
  testBridges: Set<string>,
  knownVeths?: Set<string>,
): Promise<HostSnapshot> {
  const [linkRes, addrRes, r4Res, r6Res] = await Promise.all([
    run('ip', ['-j', 'link']),
    run('ip', ['-j', 'addr']),
    run('ip', ['-j', 'route']),
    run('ip', ['-j', '-6', 'route']),
  ]);
  expect(linkRes.code, linkRes.stderr).toBe(0);
  expect(addrRes.code, addrRes.stderr).toBe(0);
  expect(r4Res.code, r4Res.stderr).toBe(0);
  expect(r6Res.code, r6Res.stderr).toBe(0);

  const rawLinks = JSON.parse(linkRes.stdout) as IpLinkEntry[];
  const rawAddrs = JSON.parse(addrRes.stdout) as IpAddrEntry[];
  const rawR4 = JSON.parse(r4Res.stdout) as IpRouteEntry[];
  const rawR6 = JSON.parse(r6Res.stdout) as IpRouteEntry[];

  const isIgnoredIface = (entry: { ifname: string; master?: string }) => {
    if (testBridges.has(entry.ifname) || (entry.master && testBridges.has(entry.master))) return true;
    // Ignore veths of other containers that appear/disappear concurrently during the test.
    if (knownVeths && entry.ifname.startsWith('veth') && !knownVeths.has(entry.ifname)) return true;
    return false;
  };

  const ignoredNames = new Set(rawLinks.filter(isIgnoredIface).map((l) => l.ifname));
  for (const b of testBridges) ignoredNames.add(b);
  // The four ip calls run concurrently, so a veth of another container can show up in the
  // route list but not yet in the link list; judge route devices by name as well.
  const isIgnoredDev = (dev: string | undefined) =>
    !!dev && (ignoredNames.has(dev) || isIgnoredIface({ ifname: dev }));

  return {
    links: rawLinks.map((l) => l.ifname).filter((n) => !ignoredNames.has(n)).sort(),
    addrs: rawAddrs
      .filter((a) => !ignoredNames.has(a.ifname))
      .map((a) => ({
        ifname: a.ifname,
        addrs: (a.addr_info ?? []).map(({ family, local, prefixlen, scope }) => ({
          family,
          local,
          prefixlen,
          scope,
        })),
      }))
      .sort((a, b) => a.ifname.localeCompare(b.ifname)),
    routesV4: rawR4.filter((r) => !isIgnoredDev(r.dev)).map(normalizeRoute),
    routesV6: rawR6.filter((r) => !isIgnoredDev(r.dev)).map(normalizeRoute),
    resolvConf: fs.readFileSync('/etc/resolv.conf', 'utf8'),
  };
}

describe.skipIf(skipDocker)('host-diff integration (AC4)', () => {
  const cleanupTargets: Array<{ containerName: string; networkName: string }> = [];

  afterEach(async () => {
    while (cleanupTargets.length > 0) {
      const t = cleanupTargets.pop()!;
      await deleteSandbox(t).catch(() => {});
    }
  });

  it('leaves host links, addrs, routes and /etc/resolv.conf unchanged after Start, Reset and Delete', async () => {
    const hex = randomBytes(3).toString('hex');
    const targets = {
      containerName: `net-dojo-test-hd-${hex}`,
      networkName: `net-dojo-test-hdnet-${hex}`,
      imageTag: sandboxImage(),
    };
    cleanupTargets.push(targets);

    const lab: Lab = {
      id: 'host-diff-lab',
      title: 'Host diff test',
      module: 1,
      competencies: ['net.1.test'],
      kind: 'guided',
      level: 1,
      minutes: 5,
      env: 'sandbox',
      learner: { sysAdmin: false },
      objectives: ['Check host state'],
      topology: {
        nodes: ['n1', 'n2'],
        links: [{ a: 'n1:eth0', b: 'n2:eth0' }],
        addresses: {
          'n1:eth0': ['10.40.0.1/24'],
          'n2:eth0': ['10.40.0.2/24'],
        },
        routes: {},
      },
      setup: { steps: [] },
      checks: [
        {
          id: 'chk',
          description: 'true',
          type: 'exec-output',
          node: 'n1',
          argv: ['/usr/bin/true'],
          equals: '',
          weight: 1,
          timeoutMs: 3000,
          retryMs: 0,
        },
      ],
      hints: ['h1', 'h2', 'h3'],
    };

    const beforeLinksRes = await run('ip', ['-j', 'link']);
    const baselineVeths = new Set(
      (JSON.parse(beforeLinksRes.stdout) as IpLinkEntry[])
        .map((l) => l.ifname)
        .filter((n) => n.startsWith('veth')),
    );

    const before = await takeHostSnapshot(await getTestBridgeNames(null), baselineVeths);

    // Start
    await startSandbox(lab, targets);
    const bridgesAfterStart = await getTestBridgeNames(targets.networkName);
    expect(bridgesAfterStart.size).toBeGreaterThanOrEqual(1);
    const afterStart = await takeHostSnapshot(bridgesAfterStart, baselineVeths);
    expect(afterStart).toEqual(before);

    // Reset (a second startSandbox on the running sandbox)
    await startSandbox(lab, targets);
    const bridgesAfterReset = await getTestBridgeNames(targets.networkName);
    expect(bridgesAfterReset.size).toBeGreaterThanOrEqual(1);
    const afterReset = await takeHostSnapshot(bridgesAfterReset, baselineVeths);
    expect(afterReset).toEqual(before);

    // Delete
    await deleteSandbox(targets);
    const netAfterDelete = await run('docker', ['network', 'inspect', targets.networkName]);
    expect(netAfterDelete.code).not.toBe(0);
    const afterDelete = await takeHostSnapshot(await getTestBridgeNames(null), baselineVeths);
    expect(afterDelete).toEqual(before);
  }, 60_000);

  it.skip('host nftables/iptables ruleset unchanged (reading the host ruleset needs root; not run by this suite)', () => {
    // Intentionally skipped: reading host nftables/iptables requires root privileges (no sudo in tests).
  });
});
