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
  addr_info?: Array<{ family: string; local: string; prefixlen: number; scope?: string; temporary?: boolean }>;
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
  /** Bridges of Docker networks not named net-dojo-*, kept so a comparison can drop the ones that came or went. */
  foreignBridges: string[];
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
 * - veth* ports of a foreign bridge (AC13); the foreign bridge itself stays, see
 *   withoutTransientForeignBridges
 */
export function filterIgnoredHostLinks(
  links: readonly IpLinkEntry[],
  opts: {
    testBridges: ReadonlySet<string>;
    baselineBridges?: ReadonlySet<string>;
    /** Bridges of Docker networks the app does not own (not named net-dojo-*): their ports come and go (AC13). */
    foreignBridges?: ReadonlySet<string>;
  },
): Set<string> {
  const skip = opts.testBridges;
  const ignored = new Set<string>(skip);

  for (const entry of links) {
    // Docker gives its bridges veth ports only; another interface enslaved to a foreign bridge still counts.
    const foreignPort = entry.ifname.startsWith('veth') && !!entry.master && !!opts.foreignBridges?.has(entry.master);
    if (skip.has(entry.ifname) || (entry.master && skip.has(entry.master)) || foreignPort) {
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

/**
 * Bridge interfaces of Docker networks not named net-dojo-* (another project on this machine), from
 * `docker network ls` lines `<name>\t<id>\t<driver>\t<com.docker.network.bridge.name option>`.
 */
export function parseForeignBridgeNames(stdout: string): Set<string> {
  const bridges = new Set<string>();
  for (const line of stdout.trim().split('\n').filter(Boolean)) {
    const [name = '', id = '', driver = '', custom = ''] = line.split('\t');
    if (driver !== 'bridge' || name.startsWith('net-dojo-') || !id) continue;
    bridges.add(custom.trim() || `br-${id.slice(0, 12)}`);
  }
  return bridges;
}

async function getForeignBridgeNames(): Promise<Set<string>> {
  const res = await run('docker', [
    'network',
    'ls',
    '--no-trunc',
    '--format',
    '{{.Name}}\t{{.ID}}\t{{.Driver}}',
  ]);
  if (res.code !== 0) return new Set();
  // The custom bridge name is only in inspect; the default network has docker0 there.
  const lines = await Promise.all(
    res.stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(async (line) => {
        const [name = '', id = '', driver = ''] = line.split('\t');
        if (driver !== 'bridge' || name.startsWith('net-dojo-')) return line;
        const opt = await run('docker', [
          'network',
          'inspect',
          '--format',
          '{{index .Options "com.docker.network.bridge.name"}}',
          id,
        ]);
        return `${name}\t${id}\t${driver}\t${opt.code === 0 ? opt.stdout.trim().replace('<no value>', '') : ''}`;
      }),
  );
  return parseForeignBridgeNames(lines.join('\n'));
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

export interface RawHostState {
  links: IpLinkEntry[];
  addrs: IpAddrEntry[];
  routesV4: IpRouteEntry[];
  routesV6: IpRouteEntry[];
  resolvConf: string;
  sysctls: HostSysctls;
}

/** The comparable host state, without what the app never causes (see filterIgnoredHostLinks). */
export function buildHostSnapshot(
  raw: RawHostState,
  opts: { testBridges: ReadonlySet<string>; baselineBridges?: ReadonlySet<string>; foreignBridges?: ReadonlySet<string> },
): HostSnapshot {
  const ignoredNames = filterIgnoredHostLinks(raw.links, opts);
  const isIgnoredDev = (dev: string | undefined) => !!dev && ignoredNames.has(dev);

  return {
    links: raw.links.map((l) => l.ifname).filter((n) => !ignoredNames.has(n)).sort(),
    addrs: raw.addrs
      .filter((a) => !ignoredNames.has(a.ifname))
      .map((a) => ({
        ifname: a.ifname,
        // IPv6 privacy addresses rotate on their own (AC13); the stable ones still count.
        addrs: (a.addr_info ?? [])
          .filter((i) => !i.temporary)
          .map(({ family, local, prefixlen, scope }) => ({ family, local, prefixlen, scope })),
      }))
      .sort((a, b) => a.ifname.localeCompare(b.ifname)),
    routesV4: raw.routesV4.filter((r) => !isIgnoredDev(r.dev)).map(normalizeRoute),
    routesV6: raw.routesV6.filter((r) => !isIgnoredDev(r.dev)).map(normalizeRoute),
    resolvConf: raw.resolvConf,
    sysctls: raw.sysctls,
    foreignBridges: [...(opts.foreignBridges ?? [])].filter((b) => raw.links.some((l) => l.ifname === b)).sort(),
  };
}

/**
 * Drops, from both snapshots, the foreign bridges present in only one of them (another project's
 * network created or removed meanwhile, AC13). A foreign bridge present in both is still compared, so a
 * route or address added on docker0 or an existing br-* is reported.
 */
export function withoutTransientForeignBridges(before: HostSnapshot, after: HostSnapshot): [HostSnapshot, HostSnapshot] {
  const transient = new Set(symmetricDiffStrings(before.foreignBridges, after.foreignBridges));
  const strip = (s: HostSnapshot): HostSnapshot => ({
    ...s,
    links: s.links.filter((n) => !transient.has(n)),
    addrs: s.addrs.filter((a) => !transient.has(a.ifname)),
    routesV4: s.routesV4.filter((r) => !(r.dev && transient.has(r.dev))),
    routesV6: s.routesV6.filter((r) => !(r.dev && transient.has(r.dev))),
    foreignBridges: s.foreignBridges.filter((n) => !transient.has(n)),
  });
  return [strip(before), strip(after)];
}

export async function takeHostSnapshot(
  testBridges: Set<string>,
  baseline?: HostBaseline,
): Promise<HostSnapshot> {
  const [linkRes, addrRes, r4Res, r6Res, foreignBridges] = await Promise.all([
    run('ip', ['-j', 'link']),
    run('ip', ['-j', 'addr']),
    run('ip', ['-j', 'route']),
    run('ip', ['-j', '-6', 'route']),
    getForeignBridgeNames(),
  ]);
  expect(linkRes.code, linkRes.stderr).toBe(0);
  expect(addrRes.code, addrRes.stderr).toBe(0);
  expect(r4Res.code, r4Res.stderr).toBe(0);
  expect(r6Res.code, r6Res.stderr).toBe(0);

  return buildHostSnapshot(
    {
      links: JSON.parse(linkRes.stdout) as IpLinkEntry[],
      addrs: JSON.parse(addrRes.stdout) as IpAddrEntry[],
      routesV4: JSON.parse(r4Res.stdout) as IpRouteEntry[],
      routesV6: JSON.parse(r6Res.stdout) as IpRouteEntry[],
      resolvConf: fs.readFileSync('/etc/resolv.conf', 'utf8'),
      sysctls: readHostSysctls(),
    },
    { testBridges, baselineBridges: baseline?.baselineBridges, foreignBridges },
  );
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

export function parseDockerNetworkNames(stdout: string): string[] {
  const names = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) names.add(trimmed);
  }
  return [...names].sort();
}

/**
 * Returns Docker network names present in `after` but not in `before` that do not start with `net-dojo-`.
 */
export function findNewForeignNetworks(before: readonly string[], after: readonly string[]): string[] {
  const beforeSet = new Set(before);
  const added = new Set<string>();
  for (const name of after) {
    if (!beforeSet.has(name) && !name.startsWith('net-dojo-')) {
      added.add(name);
    }
  }
  return [...added].sort();
}

export async function getDockerNetworkNames(): Promise<string[]> {
  const res = await run('docker', ['network', 'ls', '--format', '{{.Name}}']);
  expect(res.code, res.stderr).toBe(0);
  return parseDockerNetworkNames(res.stdout);
}

/**
 * Asserts no Docker network without the `net-dojo-` prefix appeared between `before` and `takeAfter()`.
 * Takes no name-based allowlist; retries `takeAfter()` once on mismatch to rule out transient
 * concurrent network churn from unrelated tools on the host.
 */
export async function assertNoNewForeignNetworks(
  before: readonly string[],
  takeAfter: () => Promise<readonly string[]>,
): Promise<void> {
  let added = findNewForeignNetworks(before, await takeAfter());
  if (added.length > 0) {
    added = findNewForeignNetworks(before, await takeAfter());
  }
  if (added.length > 0) {
    throw new Error(`Unexpected non-net-dojo Docker network(s) created: ${added.join(', ')}`);
  }
}

export async function assertHostSnapshotUnchanged(
  before: HostSnapshot,
  takeAfter: () => Promise<HostSnapshot>,
): Promise<void> {
  let [b, after] = withoutTransientForeignBridges(before, await takeAfter());
  if (JSON.stringify(after) !== JSON.stringify(b) && isOnlyVethDiff(b, after)) {
    // Flake guard: transient masterless veth from another container starting on this machine.
    [b, after] = withoutTransientForeignBridges(before, await takeAfter());
  }
  expect(after).toEqual(b);
}
