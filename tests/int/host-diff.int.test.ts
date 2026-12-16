import { randomBytes } from 'node:crypto';
import { describe, it, expect, afterEach } from 'vitest';
import type { Lab } from '@net-dojo/shared';
import { deleteSandbox, startSandbox } from '../../apps/api/src/env/sandbox.js';
import {
  assertHostSnapshotUnchanged,
  collectHostBaseline,
  getTestBridgeNames,
  takeHostSnapshot,
} from './helpers/host-snapshot.js';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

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

    const baseline = await collectHostBaseline();
    const before = await takeHostSnapshot(await getTestBridgeNames(null), baseline);

    // Start
    await startSandbox(lab, targets);
    const bridgesAfterStart = await getTestBridgeNames(targets.networkName);
    expect(bridgesAfterStart.size).toBeGreaterThanOrEqual(1);
    await assertHostSnapshotUnchanged(before, async () =>
      takeHostSnapshot(await getTestBridgeNames(targets.networkName), baseline),
    );

    // Reset (a second startSandbox on the running sandbox)
    await startSandbox(lab, targets);
    const bridgesAfterReset = await getTestBridgeNames(targets.networkName);
    expect(bridgesAfterReset.size).toBeGreaterThanOrEqual(1);
    await assertHostSnapshotUnchanged(before, async () =>
      takeHostSnapshot(await getTestBridgeNames(targets.networkName), baseline),
    );

    // Delete
    await deleteSandbox(targets);
    const netAfterDelete = await run('docker', ['network', 'inspect', targets.networkName]);
    expect(netAfterDelete.code).not.toBe(0);
    await assertHostSnapshotUnchanged(before, async () =>
      takeHostSnapshot(await getTestBridgeNames(null), baseline),
    );
  }, 60_000);

  it.skip('host nftables/iptables ruleset unchanged (reading the host ruleset needs root; not run by this suite)', () => {
    // Intentionally skipped: reading host nftables/iptables requires root privileges (no sudo in tests).
  });
});
