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
  baselineBridges: Set<string>;
}

export function isDockerBridgeName(name: string): boolean {
  return name === 'docker0' || /^br-[0-9a-f]{12}$/.test(name);
}

/**
 * Returns interface names to ignore in host-diff:
 * - our own test bridges and any interface whose master is one of them
 * - veth* interfaces whose master is a baseline bridge or a Docker bridge (AC12)
 */
export function filterIgnoredHostLinks(
  links: readonly IpLinkEntry[],
  opts: {
    testBridges: ReadonlySet<string>;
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

export function parseTestNetworkBridgeNames(stdout: string): Set<string> {
  const bridges = new Set<string>();
  for (const line of stdout.trim().split('\n').filter(Boolean)) {
    const [name, id] = line.split('\t');
    if (name && id && name.startsWith('net-dojo-test-')) {
      bridges.add(`br-${id.slice(0, 12)}`);
    }
  }
  return bridges;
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
  const listRes = await run('docker', [
    'network',
    'ls',
    '--filter',
    'name=net-dojo-test',
    '--format',
    '{{.Name}}\t{{.ID}}',
  ]);
  if (listRes.code === 0) {
    for (const b of parseTestNetworkBridgeNames(listRes.stdout)) {
      bridges.add(b);
    }
  }
  return bridges;
}

export async function collectHostBaseline(): Promise<HostBaseline> {
  const res = await run('ip', ['-j', 'link']);
  expect(res.code, res.stderr).toBe(0);
  const links = JSON.parse(res.stdout) as IpLinkEntry[];
  const baselineBridges = new Set<string>();
  for (const l of links) {
    if (l.master) baselineBridges.add(l.master);
    if (isDockerBridgeName(l.ifname)) baselineBridges.add(l.ifname);
  }
  return { baselineBridges };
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

function symmetricDiffStrings(a: readonly string[], b: readonly string[]): string[] {
  const setA = new Set(a);
  const setB = new Set(b);
  const diff: string[] = [];
  for (const x of setA) if (!setB.has(x)) diff.push(x);
  for (const x of setB) if (!setA.has(x)) diff.push(x);
  return diff;
}

export function isOnlyVethDiff(before: HostSnapshot, after: HostSnapshot): boolean {
  if (before.resolvConf !== after.resolvConf) return false;
  if (JSON.stringify(before.sysctls) !== JSON.stringify(after.sysctls)) return false;

  const linkDiff = symmetricDiffStrings(before.links, after.links);
  if (!linkDiff.every((n) => n.startsWith('veth'))) return false;

  const beforeAddrs = new Map(before.addrs.map((a) => [a.ifname, JSON.stringify(a.addrs)]));
  const afterAddrs = new Map(after.addrs.map((a) => [a.ifname, JSON.stringify(a.addrs)]));
  for (const name of new Set([...beforeAddrs.keys(), ...afterAddrs.keys()])) {
    if (beforeAddrs.get(name) !== afterAddrs.get(name) && !name.startsWith('veth')) {
      return false;
    }
  }

  const filterNonVethRoutes = (routes: readonly IpRouteEntry[]) =>
    routes.filter((r) => !(typeof r.dev === 'string' && r.dev.startsWith('veth')));
  if (
    JSON.stringify(filterNonVethRoutes(before.routesV4)) !==
    JSON.stringify(filterNonVethRoutes(after.routesV4))
  ) {
    return false;
  }
  if (
    JSON.stringify(filterNonVethRoutes(before.routesV6)) !==
    JSON.stringify(filterNonVethRoutes(after.routesV6))
  ) {
    return false;
  }

  return true;
}

export async function assertHostSnapshotUnchanged(
  before: HostSnapshot,
  takeAfter: () => Promise<HostSnapshot>,
): Promise<void> {
  let after = await takeAfter();
  if (JSON.stringify(after) !== JSON.stringify(before) && isOnlyVethDiff(before, after)) {
    // Flake guard: transient masterless veth from another container starting on this machine.
    after = await takeAfter();
  }
  expect(after).toEqual(before);
}
