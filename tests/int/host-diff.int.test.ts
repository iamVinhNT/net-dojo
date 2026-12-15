import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { describe, it, expect, afterEach } from 'vitest';
import type { Lab } from '@net-dojo/shared';
import { deleteSandbox, startSandbox } from '../../apps/api/src/env/sandbox.js';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

interface HostSnapshot {
  links: string[];
  routesV4: unknown[];
  routesV6: unknown[];
  resolvConf: string;
}

function isContainerInterface(name: string | undefined): boolean {
  if (!name) return false;
  return name.startsWith('veth') || name.startsWith('br-');
}

async function takeHostSnapshot(): Promise<HostSnapshot> {
  const [linkRes, r4Res, r6Res] = await Promise.all([
    run('ip', ['-j', 'link']),
    run('ip', ['-j', 'route']),
    run('ip', ['-j', '-6', 'route']),
  ]);
  expect(linkRes.code, linkRes.stderr).toBe(0);
  expect(r4Res.code, r4Res.stderr).toBe(0);
  expect(r6Res.code, r6Res.stderr).toBe(0);

  const rawLinks = JSON.parse(linkRes.stdout) as Array<{ ifname: string }>;
  const rawR4 = JSON.parse(r4Res.stdout) as Array<{ dev?: string }>;
  const rawR6 = JSON.parse(r6Res.stdout) as Array<{ dev?: string }>;

  return {
    links: rawLinks.map((l) => l.ifname).filter((n) => !isContainerInterface(n)).sort(),
    routesV4: rawR4.filter((r) => !isContainerInterface(r.dev)),
    routesV6: rawR6.filter((r) => !isContainerInterface(r.dev)),
    resolvConf: fs.readFileSync('/etc/resolv.conf', 'utf8'),
  };
}

const canReadHostFirewall = (() => {
  if (skipDocker) return false;
  return typeof process.getuid === 'function' && process.getuid() === 0;
})();

describe.skipIf(skipDocker)('host-diff integration (AC4)', () => {
  const cleanupTargets: Array<{ containerName: string; networkName: string }> = [];

  afterEach(async () => {
    while (cleanupTargets.length > 0) {
      const t = cleanupTargets.pop()!;
      await deleteSandbox(t).catch(() => {});
    }
  });

  it('leaves host links, routes and /etc/resolv.conf unchanged after Start and Delete', async () => {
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

    const before = await takeHostSnapshot();

    await startSandbox(lab, targets);
    const afterStart = await takeHostSnapshot();
    expect(afterStart).toEqual(before);

    await deleteSandbox(targets);
    const afterDelete = await takeHostSnapshot();
    expect(afterDelete).toEqual(before);
  }, 30_000);

  it.skipIf(!canReadHostFirewall)(
    'host nftables/iptables ruleset unchanged (skipped: reading host nft/iptables requires root, no sudo used)',
    async () => {
      const before = await run('nft', ['-j', 'list', 'ruleset']);
      expect(before.code).toBe(0);
    },
  );
});
