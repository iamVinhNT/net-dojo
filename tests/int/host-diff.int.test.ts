import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterEach, afterAll } from 'vitest';
import type { Lab } from '@net-dojo/shared';
import {
  K8S_JOB_CREATE,
  deleteCluster,
  loadImagesLock,
  makeCreateClusterRunner,
} from '../../apps/api/src/env/k8s.js';
import { deleteSandbox, startSandbox } from '../../apps/api/src/env/sandbox.js';
import { startJob } from '../../apps/api/src/jobs/index.js';
import {
  assertHostSnapshotUnchanged,
  assertNoNewForeignNetworks,
  collectHostBaseline,
  findNewForeignNetworks,
  getDockerNetworkNames,
  getTestBridgeNames,
  takeHostSnapshot,
} from './helpers/host-snapshot.js';
import { run, sandboxImage, skipDocker, testName } from './helpers/sandbox.js';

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

describe.skipIf(skipDocker)('host-diff integration for kind cluster (AC22)', () => {
  const clusterName = testName('k8s');
  const networkName = testName('kind');
  let tmpDir: string | null = null;
  let kubeconfigPath = '';

  afterAll(async () => {
    if (tmpDir) {
      await deleteCluster(undefined, {
        clusterName,
        networkName,
        kubeconfigPath,
        dataDir: tmpDir,
      }).catch(() => {});
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('flags a new non-net-dojo Docker network in the decoy case', async () => {
    const decoyNet = `kind-decoy-${randomBytes(3).toString('hex')}`;
    const beforeNets = await getDockerNetworkNames();
    try {
      const res = await run('docker', ['network', 'create', decoyNet]);
      expect(res.code, res.stderr).toBe(0);

      const afterNets = await getDockerNetworkNames();
      expect(findNewForeignNetworks(beforeNets, afterNets)).toEqual([decoyNet]);
      await expect(assertNoNewForeignNetworks(beforeNets, getDockerNetworkNames)).rejects.toThrow(decoyNet);
    } finally {
      await run('docker', ['network', 'rm', decoyNet]).catch(() => {});
    }
  }, 30_000);

  it('leaves host links, addrs, routes and foreign Docker networks unchanged across kind create and delete', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-k8s-hd-'));
    kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    const busybox = loadImagesLock().busybox;
    expect(busybox).toBeDefined();

    const opts = {
      clusterName,
      networkName,
      kubeconfigPath,
      dataDir: tmpDir,
      images: [busybox!],
    };

    const baseline = await collectHostBaseline();
    const before = await takeHostSnapshot(await getTestBridgeNames(null), baseline);

    // Take network snapshots tightly around create/delete to avoid unrelated host churn.
    const netsBeforeCreate = await getDockerNetworkNames();
    const job = startJob(K8S_JOB_CREATE, `Create ${clusterName}`, makeCreateClusterRunner(opts), {
      env: 'k8s',
    });
    await job.promise;
    expect(job.state).toBe('succeeded');
    await assertNoNewForeignNetworks(netsBeforeCreate, getDockerNetworkNames);

    await assertHostSnapshotUnchanged(before, async () =>
      takeHostSnapshot(await getTestBridgeNames(networkName), baseline),
    );

    const kindNetBeforeDelete = await run('docker', ['network', 'inspect', networkName]);
    expect(kindNetBeforeDelete.code, kindNetBeforeDelete.stderr).toBe(0);

    const netsBeforeDelete = await getDockerNetworkNames();
    await deleteCluster(undefined, opts);
    await assertNoNewForeignNetworks(netsBeforeDelete, getDockerNetworkNames);

    const kindNetAfterDelete = await run('docker', ['network', 'inspect', networkName]);
    expect(kindNetAfterDelete.code, 'test kind network should be removed after deleteCluster').not.toBe(0);

    await assertHostSnapshotUnchanged(before, async () =>
      takeHostSnapshot(await getTestBridgeNames(null), baseline),
    );
  }, 240_000);
});
