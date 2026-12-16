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

  async function probeGateway(
    mode: 'macvlan' | 'ipvlan-l2' | 'ipvlan-l3',
    sourceIp: string,
  ) {
    const dev = mode === 'macvlan' ? 'mv0' : 'iv0';
    const linkType =
      mode === 'macvlan'
        ? 'type macvlan mode bridge'
        : mode === 'ipvlan-l2'
          ? 'type ipvlan mode l2'
          : 'type ipvlan mode l3';
    const script = [
      'cleanup() { ip link del ' + dev + ' >/dev/null 2>&1 || true; ip link del t4 >/dev/null 2>&1 || true; }',
      'trap cleanup EXIT',
      'ip link add t4 type veth peer name t5 && ip link set t5 netns 1',
      `ip link add ${dev} link-netnsid 0 link if${targets.eth0IfIndex} ${linkType}`,
      `ip addr add ${sourceIp}/${targets.prefixLen} dev ${dev} && ip link set ${dev} up`,
      `ping -c2 -W2 ${targets.gateway}`,
    ].join('\n');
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

    const inspectCtr = await run('docker', [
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

  it('control: macvlan and ipvlan l2 reach the gateway before installing the egress filter', async () => {
    const mvRes = await probeGateway('macvlan', targets.freeIp);
    expect(mvRes.code, mvRes.stderr).toBe(0);

    const ivRes = await probeGateway('ipvlan-l2', targets.freeIp);
    expect(ivRes.code, ivRes.stderr).toBe(0);
  }, 30_000);

  it('blocks macvlan and ipvlan (l2 and l3, including spoofed IP) after installEgressFilter, while ttyd remains reachable', async () => {
    await installEgressFilter(containerName, networkName);

    const mvFree = await probeGateway('macvlan', targets.freeIp);
    expect(mvFree.code).not.toBe(0);

    const ivL2Free = await probeGateway('ipvlan-l2', targets.freeIp);
    expect(ivL2Free.code).not.toBe(0);

    const ivL2Spoof = await probeGateway('ipvlan-l2', targets.ip);
    expect(ivL2Spoof.code).not.toBe(0);

    const ivL3Spoof = await probeGateway('ipvlan-l3', targets.ip);
    expect(ivL3Spoof.code).not.toBe(0);

    // Learner cannot view or delete root-netns nftables rules or enter netns 1.
    const nftCheck = await execInNode(
      'n1',
      'nft list table netdev sandbox_egress 2>/dev/null || nsenter --net=/proc/1/ns/net true 2>/dev/null',
    );
    expect(nftCheck.code).not.toBe(0);

    // ttyd in root netns remains reachable from the host over the sandbox network.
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

    let status = 0;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        status = await httpGetStatus(targets.ip, 7681);
        if (status === 200) break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    expect(status).toBe(200);
  }, 45_000);
});
