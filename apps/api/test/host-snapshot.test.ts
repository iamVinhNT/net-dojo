import { describe, it, expect } from 'vitest';
import {
  buildHostSnapshot,
  filterIgnoredHostLinks,
  findNewForeignNetworks,
  parseDockerNetworkNames,
  parseForeignBridgeNames,
  withoutTransientForeignBridges,
  isDockerBridgeName,
  isOnlyVethDiff,
  parseTestNetworkBridgeNames,
  type HostSnapshot,
  type IpLinkEntry,
} from '../../../tests/int/helpers/host-snapshot.js';

describe('host-snapshot veth filter (AC12)', () => {
  it('recognizes Docker bridge names (docker0 and br-<12-hex>)', () => {
    expect(isDockerBridgeName('docker0')).toBe(true);
    expect(isDockerBridgeName('br-123456abcdef')).toBe(true);
    expect(isDockerBridgeName('br0')).toBe(false);
    expect(isDockerBridgeName('virbr0')).toBe(false);
  });

  it('ignores new veths only when master is a baseline bridge, test bridge, or Docker bridge', () => {
    const baselineLinks: IpLinkEntry[] = [
      { ifname: 'lo' },
      { ifname: 'eth0' },
      { ifname: 'docker0' },
      { ifname: 'br-aabbccddeeff' },
      { ifname: 'virbr0' },
      { ifname: 'veth-old', master: 'docker0' },
    ];
    const baselineBridges = new Set(['docker0', 'br-aabbccddeeff', 'virbr0']);
    const testBridges = new Set(['br-112233445566']);

    const afterLinks: IpLinkEntry[] = [
      ...baselineLinks,
      // Allowed new veths:
      { ifname: 'veth-our-test', master: 'br-112233445566' },
      { ifname: 'veth-other-docker', master: 'br-998877665544' },
      { ifname: 'veth-docker0', master: 'docker0' },
      { ifname: 'veth-virbr', master: 'virbr0' },
      // Disallowed new veths (must NOT be ignored -> fail host-diff):
      { ifname: 'veth-leaked-nomaster' },
      { ifname: 'veth-leaked-roguebr', master: 'roguebr0' },
    ];

    const ignored = filterIgnoredHostLinks(afterLinks, {
      testBridges,
      baselineBridges,
    });

    expect(ignored.has('veth-our-test')).toBe(true);
    expect(ignored.has('veth-other-docker')).toBe(true);
    expect(ignored.has('veth-docker0')).toBe(true);
    expect(ignored.has('veth-virbr')).toBe(true);
    expect(ignored.has('veth-old')).toBe(true);

    expect(ignored.has('veth-leaked-nomaster')).toBe(false);
    expect(ignored.has('veth-leaked-roguebr')).toBe(false);
  });

  it('keeps only network names starting with net-dojo-test- in parseTestNetworkBridgeNames', () => {
    const stdout = [
      'net-dojo-test-net-111111\taabbccddeeff112233',
      'other-net-dojo-test-222222\t998877665544332211',
      'net-dojo-net\t001122334455667788',
    ].join('\n');
    const bridges = parseTestNetworkBridgeNames(stdout);
    expect([...bridges]).toEqual(['br-aabbccddeeff']);
  });

  it('detects when the only snapshot difference is transient veths', () => {
    const base: HostSnapshot = {
      links: ['eth0', 'lo'],
      addrs: [{ ifname: 'lo', addrs: [] }],
      routesV4: [],
      routesV6: [],
      resolvConf: 'nameserver 127.0.0.53\n',
      sysctls: {
        ipv4IpForward: '0',
        ipv4ConfAllForwarding: '0',
        ipv6ConfAllForwarding: '0',
      },
      foreignBridges: [],
    };
    const withTransientVeth: HostSnapshot = {
      ...base,
      links: ['eth0', 'lo', 'vethabc123'],
      addrs: [...base.addrs, { ifname: 'vethabc123', addrs: [] }],
      routesV6: [{ dst: 'fe80::/64', dev: 'vethabc123' }],
    };
    expect(isOnlyVethDiff(base, withTransientVeth)).toBe(true);

    const withSysctlDiff: HostSnapshot = {
      ...withTransientVeth,
      sysctls: { ...base.sysctls, ipv4IpForward: '1' },
    };
    expect(isOnlyVethDiff(base, withSysctlDiff)).toBe(false);

    const withNonVethLink: HostSnapshot = {
      ...base,
      links: ['eth0', 'lo', 'dummy0'],
    };
    expect(isOnlyVethDiff(base, withNonVethLink)).toBe(false);
  });
});

// AC13 of docs/specs/2026-12-17-stage-b-hardening.md: changes the app did not make (another project's
// Docker network, a rotated IPv6 temporary address) do not fail host-diff; net-dojo-* changes still do.
describe('host-snapshot ignores foreign Docker networks and IPv6 temporary addresses (AC13)', () => {
  it('parses bridge names of Docker networks not named net-dojo-*, honouring a custom bridge name', () => {
    const stdout = [
      'vtcc-data-studio_default\tf0354cc33590aa11bb\tbridge\t',
      'bridge\t1111111111112222\tbridge\tdocker0',
      'custom\t3333333333334444\tbridge\tmybr0',
      'net-dojo-kind\t5555555555556666\tbridge\t',
      'net-dojo-test-x\t7777777777778888\tbridge\t',
      'host\t9999999999990000\thost\t',
      'none\taaaaaaaaaaaabbbb\tnull\t',
    ].join('\n');
    expect([...parseForeignBridgeNames(stdout)].sort()).toEqual(['br-f0354cc33590', 'docker0', 'mybr0']);
  });

  const sysctls = { ipv4IpForward: '1', ipv4ConfAllForwarding: '1', ipv6ConfAllForwarding: '0' };
  const raw = (extra: { links?: unknown[]; addrs?: unknown[]; r4?: unknown[]; tempAddr?: string }) => ({
    links: [{ ifname: 'lo' }, { ifname: 'wlp0s20f3' }, ...(extra.links ?? [])],
    addrs: [
      { ifname: 'lo', addr_info: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      {
        ifname: 'wlp0s20f3',
        addr_info: [
          { family: 'inet', local: '192.168.1.20', prefixlen: 24, scope: 'global', dynamic: true },
          { family: 'inet6', local: '2001:db8::1', prefixlen: 64, scope: 'global', mngtmpaddr: true },
          { family: 'inet6', local: extra.tempAddr ?? '2001:db8::aaaa', prefixlen: 64, scope: 'global', temporary: true },
        ],
      },
      ...(extra.addrs ?? []),
    ],
    routesV4: [{ dst: 'default', gateway: '192.168.1.1', dev: 'wlp0s20f3' }, ...(extra.r4 ?? [])],
    routesV6: [],
    resolvConf: 'nameserver 127.0.0.53\n',
    sysctls,
  });
  const opts = (foreign: string[]) => ({ testBridges: new Set<string>(), foreignBridges: new Set(foreign) });

  const foreignNet = (extra: { addr?: string; r4?: unknown[] } = {}) =>
    raw({
      links: [{ ifname: 'br-f0354cc33590' }, { ifname: 'veth1234567', master: 'br-f0354cc33590' }],
      addrs: [{ ifname: 'br-f0354cc33590', addr_info: [{ family: 'inet', local: extra.addr ?? '172.20.0.1', prefixlen: 16 }] }],
      r4: [{ dst: '172.20.0.0/16', dev: 'br-f0354cc33590' }, ...(extra.r4 ?? [])],
    });
  const fb = opts(['br-f0354cc33590']);

  it('ignores a foreign Docker bridge that came or went, with its veths and routes', () => {
    const before = buildHostSnapshot(raw({}) as never, fb);
    const after = buildHostSnapshot(foreignNet() as never, fb);
    const [b, a] = withoutTransientForeignBridges(before, after);
    expect(a).toEqual(b);
    const [b2, a2] = withoutTransientForeignBridges(after, before);
    expect(a2).toEqual(b2);
  });

  it('ignores veths joining a foreign bridge present in both snapshots', () => {
    const before = buildHostSnapshot(foreignNet() as never, fb);
    const plusVeth = foreignNet();
    plusVeth.links.push({ ifname: 'vethabcdef0', master: 'br-f0354cc33590' } as never);
    const [b, a] = withoutTransientForeignBridges(before, buildHostSnapshot(plusVeth as never, fb));
    expect(a).toEqual(b);
  });

  it('still reports a non-veth interface enslaved to a foreign bridge', () => {
    const before = buildHostSnapshot(foreignNet() as never, fb);
    const plusDummy = foreignNet();
    plusDummy.links.push({ ifname: 'dummy0', master: 'br-f0354cc33590' } as never);
    const [b, a] = withoutTransientForeignBridges(before, buildHostSnapshot(plusDummy as never, fb));
    expect(a.links).toContain('dummy0');
    expect(a).not.toEqual(b);
  });

  it('still reports a route or address added on a foreign bridge present in both snapshots', () => {
    const before = buildHostSnapshot(foreignNet() as never, fb);
    const withRoute = buildHostSnapshot(foreignNet({ r4: [{ dst: '203.0.113.0/24', dev: 'br-f0354cc33590' }] }) as never, fb);
    const [b, a] = withoutTransientForeignBridges(before, withRoute);
    expect(a).not.toEqual(b);
    const withAddr = buildHostSnapshot(foreignNet({ addr: '172.20.0.2' }) as never, fb);
    const [b2, a2] = withoutTransientForeignBridges(before, withAddr);
    expect(a2).not.toEqual(b2);
  });

  it('ignores a rotated IPv6 temporary address but not a changed stable one', () => {
    const before = buildHostSnapshot(raw({}) as never, opts([]));
    expect(buildHostSnapshot(raw({ tempAddr: '2001:db8::bbbb' }) as never, opts([]))).toEqual(before);
    const stableChanged = raw({});
    (stableChanged.addrs[1] as { addr_info: Array<{ local: string }> }).addr_info[1]!.local = '2001:db8::2';
    expect(buildHostSnapshot(stableChanged as never, opts([]))).not.toEqual(before);
  });

  it('still reports a new net-dojo-* bridge and its route', () => {
    const before = buildHostSnapshot(raw({}) as never, opts([]));
    const after = buildHostSnapshot(
      raw({ links: [{ ifname: 'br-5555555555ab' }], r4: [{ dst: '172.30.0.0/16', dev: 'br-5555555555ab' }] }) as never,
      opts([]),
    );
    expect(after).not.toEqual(before);
    expect(after.links).toContain('br-5555555555ab');
  });
});

describe('host-snapshot foreign Docker network diff (AC22)', () => {
  it('parses, deduplicates, and sorts Docker network names', () => {
    const stdout = 'bridge\nhost\n\nnet-dojo-kind\nkind-decoy-1\nbridge\n  none  \n';
    expect(parseDockerNetworkNames(stdout)).toEqual(['bridge', 'host', 'kind-decoy-1', 'net-dojo-kind', 'none']);
  });

  it('flags only newly appeared networks without the net-dojo- prefix', () => {
    const before = ['bridge', 'host', 'none', 'preexisting-other'];
    const after = [
      'bridge',
      'host',
      'none',
      'preexisting-other',
      'net-dojo-kind',
      'net-dojo-test-kind-abc123',
      'net-dojo-dind',
    ];
    expect(findNewForeignNetworks(before, after)).toEqual([]);

    expect(findNewForeignNetworks(before, [...after, 'kind-decoy-42', 'kind'])).toEqual([
      'kind',
      'kind-decoy-42',
    ]);

    // Removed pre-existing networks are not flagged as newly appeared.
    expect(findNewForeignNetworks(before, ['bridge', 'host', 'none'])).toEqual([]);
  });

  it('ignores kind-node veths enslaved to a test kind bridge while keeping host links', () => {
    const testBridges = new Set(['br-a1b2c3d4e5f6']);
    const links: IpLinkEntry[] = [
      { ifname: 'lo' },
      { ifname: 'eth0' },
      { ifname: 'br-a1b2c3d4e5f6' },
      { ifname: 'veth-cp', master: 'br-a1b2c3d4e5f6' },
      { ifname: 'veth-w1', master: 'br-a1b2c3d4e5f6' },
      { ifname: 'veth-w2', master: 'br-a1b2c3d4e5f6' },
    ];
    const ignored = filterIgnoredHostLinks(links, { testBridges });
    expect(links.map((l) => l.ifname).filter((n) => !ignored.has(n))).toEqual(['lo', 'eth0']);
  });
});

