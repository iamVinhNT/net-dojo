import fs from 'node:fs';
import { expect } from 'vitest';
import { run } from './sandbox.js';

export interface IpLinkEntry {
  ifname: string;
  master?: string;
}

export interface IpAddrEntry {
  ifname: string;
  master?: string;
  addr_info?: Array<{ family: string; local: string; prefixlen: number; scope?: string }>;
}

export interface IpRouteEntry {
  dst: string;
  gateway?: string;
  dev?: string;
  flags?: string[];
  [key: string]: unknown;
}

export interface HostSysctls {
  ipv4IpForward: string;
  ipv4ConfAllForwarding: string;
  ipv6ConfAllForwarding: string;
}

export interface HostSnapshot {
  links: string[];
  addrs: Array<{
    ifname: string;
    addrs: Array<{ family: string; local: string; prefixlen: number; scope?: string }>;
  }>;
  routesV4: IpRouteEntry[];
  routesV6: IpRouteEntry[];
  resolvConf: string;
  sysctls: HostSysctls;
}

export interface HostBaseline {
  knownVeths: Set<string>;
  baselineBridges: Set<string>;
}

export function isDockerBridgeName(name: string): boolean {
  return name === 'docker0' || /^br-[0-9a-f]{12}$/.test(name);
}

/**
 * Returns interface names to ignore in host-diff:
 * - our own test bridges and any interface whose master is one of them
 * - new veth* interfaces ONLY when their master is a baseline bridge or a Docker bridge (AC12)
 */
export function filterIgnoredHostLinks(
  links: readonly IpLinkEntry[],
  opts: {
    testBridges: ReadonlySet<string>;
    knownVeths?: ReadonlySet<string>;
    baselineBridges?: ReadonlySet<string>;
  },
): Set<string> {
  const ignored = new Set<string>();
  for (const b of opts.testBridges) ignored.add(b);

  for (const entry of links) {
    if (opts.testBridges.has(entry.ifname) || (entry.master && opts.testBridges.has(entry.master))) {
      ignored.add(entry.ifname);
      continue;
    }
    if (entry.ifname.startsWith('veth')) {
      const isAllowedMaster =
        entry.master !== undefined &&
        (opts.baselineBridges?.has(entry.master) || isDockerBridgeName(entry.master));
      if (isAllowedMaster) {
        ignored.add(entry.ifname);
      }
    }
  }
  return ignored;
}

export async function getTestBridgeNames(networkName: string | null): Promise<Set<string>> {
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

export async function collectHostBaseline(): Promise<HostBaseline> {
  const res = await run('ip', ['-j', 'link']);
  expect(res.code, res.stderr).toBe(0);
  const links = JSON.parse(res.stdout) as IpLinkEntry[];
  const knownVeths = new Set<string>();
  const baselineBridges = new Set<string>();
  for (const l of links) {
    if (l.ifname.startsWith('veth')) knownVeths.add(l.ifname);
    if (l.master) baselineBridges.add(l.master);
    if (isDockerBridgeName(l.ifname)) baselineBridges.add(l.ifname);
  }
  return { knownVeths, baselineBridges };
}

function normalizeRoute(r: IpRouteEntry): IpRouteEntry {
  if (r.dev === 'docker0' && Array.isArray(r.flags)) {
    return { ...r, flags: r.flags.filter((f) => f !== 'linkdown') };
  }
  return r;
}

function readHostSysctls(): HostSysctls {
  return {
    ipv4IpForward: fs.readFileSync('/proc/sys/net/ipv4/ip_forward', 'utf8').trim(),
    ipv4ConfAllForwarding: fs.readFileSync('/proc/sys/net/ipv4/conf/all/forwarding', 'utf8').trim(),
    ipv6ConfAllForwarding: fs.readFileSync('/proc/sys/net/ipv6/conf/all/forwarding', 'utf8').trim(),
  };
}

export async function takeHostSnapshot(
  testBridges: Set<string>,
  baseline?: HostBaseline,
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

  const ignoredNames = filterIgnoredHostLinks(rawLinks, {
    testBridges,
    knownVeths: baseline?.knownVeths,
    baselineBridges: baseline?.baselineBridges,
  });

  const isIgnoredDev = (dev: string | undefined) => !!dev && ignoredNames.has(dev);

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
    sysctls: readHostSysctls(),
  };
}
