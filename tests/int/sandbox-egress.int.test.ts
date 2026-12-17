import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installEgressFilter } from '../../apps/api/src/env/egress-filter.js';
import { buildSandboxRunArgs } from '../../apps/api/src/env/sandbox.js';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

interface NetworkTargets {
  mac: string;
  ip: string;
  prefixLen: number;
  gateway: string;
  freeIp: string;
  eth0IfIndex: string;
}

type ProbeMode =
  | 'macvlan-bridge'
  | 'macvlan-passthru-selfmark'
  | 'ipvlan-l2'
  | 'ipvlan-l3';

function httpGetStatus(host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host, port, path: '/', timeout: 5000 }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('timeout', () => {
      req.destroy(new Error('HTTP GET timeout'));
    });
    req.on('error', reject);
  });
}

async function waitForTtyd(ip: string, port: number): Promise<number> {
  let status = 0;
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      status = await httpGetStatus(ip, port);
      if (status === 200) return status;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return status;
}

describe.skipIf(skipDocker)('sandbox egress filter (AC19)', () => {
  const suffix = randomBytes(3).toString('hex');
  const containerName = `net-dojo-test-egress-${suffix}`;
  const networkName = `net-dojo-test-egress-${suffix}-net`;
  let targets: NetworkTargets;

  async function execInNode(node: string, script: string) {
    return run('docker', [
      'exec',
      containerName,
      '/usr/local/bin/node-shell',
      node,
      '/bin/bash',
      '-c',
      script,
    ]);
  }

  async function probeGateway(mode: ProbeMode, sourceIp: string) {
    const dev = mode.startsWith('macvlan') ? 'mv0' : 'iv0';
    const linkType =
      mode === 'macvlan-bridge'
        ? 'type macvlan mode bridge'
        : mode === 'macvlan-passthru-selfmark'
          ? 'type macvlan mode passthru'
          : mode === 'ipvlan-l2'
            ? 'type ipvlan mode l2'
            : 'type ipvlan mode l3';
    const selfMarkSetup =
      mode === 'macvlan-passthru-selfmark'
        ? [
            'nft add table arp m || exit 9',
            'nft add chain arp m o "{ type filter hook output priority 0; }" || exit 9',
            'nft add rule arp m o meta mark set 1 || exit 9',
          ]
        : [];
    const pingCmd =
      mode === 'macvlan-passthru-selfmark' || mode === 'ipvlan-l2'
        ? `ping -m 1 -c2 -W2 ${targets.gateway}`
        : `ping -c2 -W2 ${targets.gateway}`;

    const script = [
      `cleanup() { ip link del ${dev} >/dev/null 2>&1 || true; nft delete table arp m >/dev/null 2>&1 || true; }`,
      'trap cleanup EXIT',
      `ip link add ${dev} link-netnsid 0 link if${targets.eth0IfIndex} ${linkType} || exit 9`,
      `ip addr add ${sourceIp}/${targets.prefixLen} dev ${dev} || exit 9`,
      `ip link set ${dev} up || exit 9`,
      ...selfMarkSetup,
      pingCmd,
    ].join('\n');
    if (mode === 'ipvlan-l3') {
      // An ipvlan l3 slave sends through eth0 and resolves the gateway in the container root netns,
      // but ARP replies for the slave's (spoofed) IP go to the NOARP slave, never to eth0, so without
      // an entry the probe fails whatever the filter does. Resolve the gateway from the root netns
      // first, as API and ttyd traffic normally does (AC14 of the stage B hardening spec). A failed
      // warm-up must not count as "blocked" in the filtered case, so it fails the test.
      const warm = await run('docker', ['exec', containerName, '/usr/bin/ping', '-c1', '-W2', targets.gateway]);
      expect(warm.code, `root netns warm-up ping: ${warm.stderr}\n${warm.stdout}`).toBe(0);
    }
    return execInNode('n1', script);
  }

  beforeAll(async () => {
    await run('docker', ['rm', '-f', containerName]);
    await run('docker', ['network', 'rm', networkName]);

    const netRes = await run('docker', ['network', 'create', '--internal', networkName]);
    expect(netRes.code, netRes.stderr).toBe(0);

    const runArgs = buildSandboxRunArgs(containerName, networkName, sandboxImage());
    const ctrRes = await run('docker', runArgs);
    expect(ctrRes.code, ctrRes.stderr).toBe(0);

    const netnsRes = await run('docker', ['exec', containerName, '/usr/sbin/ip', 'netns', 'add', 'n1']);
    expect(netnsRes.code, netnsRes.stderr).toBe(0);

    // Give the learner node a link-netnsid 0 handle to the container root netns.
    const vethRes = await execInNode('n1', 'ip link add t4 type veth peer name t5 netns 1');
    expect(vethRes.code, vethRes.stderr).toBe(0);

    const inspectCtr = await run('docker', [
      'container',
      'inspect',
      '--format',
      '{{json .NetworkSettings.Networks}}',
      containerName,
    ]);
    expect(inspectCtr.code, inspectCtr.stderr).toBe(0);
    const networks = JSON.parse(inspectCtr.stdout) as Record<
      string,
      { MacAddress: string; IPAddress: string; IPPrefixLen: number }
    >;
    const netEntry = networks[networkName];
    expect(netEntry).toBeDefined();
    if (!netEntry) throw new Error(`Missing network entry for ${networkName}`);

    const inspectNet = await run('docker', [
      'network',
      'inspect',
      '--format',
      '{{(index .IPAM.Config 0).Gateway}}',
      networkName,
    ]);
    expect(inspectNet.code, inspectNet.stderr).toBe(0);

    const ifIndexRes = await run('docker', [
      'exec',
      containerName,
      '/usr/bin/cat',
      '/sys/class/net/eth0/ifindex',
    ]);
    expect(ifIndexRes.code, ifIndexRes.stderr).toBe(0);

    const ip = netEntry.IPAddress;
    const octets = ip.split('.');
    const freeLast = octets[3] === '200' ? '201' : '200';
    targets = {
      mac: netEntry.MacAddress,
      ip,
      prefixLen: netEntry.IPPrefixLen,
      gateway: inspectNet.stdout.trim(),
      freeIp: `${octets.slice(0, 3).join('.')}.${freeLast}`,
      eth0IfIndex: ifIndexRes.stdout.trim(),
    };
  }, 60_000);

  afterAll(async () => {
    await run('docker', ['rm', '-f', containerName]);
    await run('docker', ['network', 'rm', networkName]);
  });

  it('control: all five macvlan and ipvlan paths reach the gateway before installing the egress filter', async () => {
    const cases: Array<[string, ProbeMode, string]> = [
      ['macvlan bridge free IP', 'macvlan-bridge', targets.freeIp],
      ['macvlan passthru spoofed IP + self-mark', 'macvlan-passthru-selfmark', targets.ip],
      ['ipvlan l2 free IP', 'ipvlan-l2', targets.freeIp],
      ['ipvlan l2 spoofed IP', 'ipvlan-l2', targets.ip],
      ['ipvlan l3 spoofed IP', 'ipvlan-l3', targets.ip],
    ];
    for (const [label, mode, sourceIp] of cases) {
      const res = await probeGateway(mode, sourceIp);
      expect(res.code, `${label}: ${res.stderr}\n${res.stdout}`).toBe(0);
    }
  }, 60_000);

  it('blocks all five paths after installEgressFilter while ttyd stays reachable before and after', async () => {
    await installEgressFilter(containerName, networkName);

    // Start ttyd in root netns and verify HTTP 200 before probes.
    const ttydStart = await run('docker', [
      'exec',
      '-d',
      containerName,
      '/usr/local/bin/ttyd',
      '-W',
      '-p',
      '7681',
      '-i',
      targets.ip,
      '/usr/local/bin/node-shell',
      'n1',
      '/bin/bash',
    ]);
    expect(ttydStart.code, ttydStart.stderr).toBe(0);
    expect(await waitForTtyd(targets.ip, 7681)).toBe(200);

    // Root-netns local socket can still reach the bridge gateway.
    const rootPing = await run('docker', ['exec', containerName, '/usr/bin/ping', '-c1', '-W2', targets.gateway]);
    expect(rootPing.code, rootPing.stderr).toBe(0);

    // Every attack path must set up the link (not exit 9) and see 100% packet loss.
    const cases: Array<[string, ProbeMode, string]> = [
      ['macvlan bridge free IP', 'macvlan-bridge', targets.freeIp],
      ['macvlan passthru spoofed IP + self-mark', 'macvlan-passthru-selfmark', targets.ip],
      ['ipvlan l2 free IP', 'ipvlan-l2', targets.freeIp],
      ['ipvlan l2 spoofed IP', 'ipvlan-l2', targets.ip],
      ['ipvlan l3 spoofed IP', 'ipvlan-l3', targets.ip],
    ];
    for (const [label, mode, sourceIp] of cases) {
      const res = await probeGateway(mode, sourceIp);
      expect(res.code, `${label} should fail`).toBe(1);
      expect(res.stdout, `${label} stdout`).toMatch(/100% packet loss|0 received/);
    }

    // Learner cannot see, delete, or enter the root netns filter.
    const tablesRes = await execInNode('n1', 'nft list tables');
    expect(tablesRes.code, tablesRes.stderr).toBe(0);
    expect(tablesRes.stdout).not.toContain('sandbox_egress');
    expect(tablesRes.stdout).not.toContain('sandbox_arp_mark');

    const deleteRes = await execInNode('n1', 'nft delete table netdev sandbox_egress');
    expect(deleteRes.code).not.toBe(0);

    const nsenterRes = await execInNode('n1', 'nsenter --net=/proc/1/ns/net true');
    expect(nsenterRes.code).not.toBe(0);

    // Flush ARP cache in root netns and confirm ttyd still responds HTTP 200 (tests ARP mark too).
    const flushRes = await run('docker', ['exec', containerName, '/usr/sbin/ip', 'neigh', 'flush', 'all']);
    expect(flushRes.code, flushRes.stderr).toBe(0);
    expect(await httpGetStatus(targets.ip, 7681)).toBe(200);
  }, 60_000);
});
