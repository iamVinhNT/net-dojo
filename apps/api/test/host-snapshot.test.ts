import { describe, it, expect } from 'vitest';
import {
  filterIgnoredHostLinks,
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
