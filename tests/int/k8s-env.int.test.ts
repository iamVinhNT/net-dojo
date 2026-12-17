import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  K8S_JOB_CREATE,
  clusterState,
  deleteCluster,
  loadImagesLock,
  makeCreateClusterRunner,
} from '../../apps/api/src/env/k8s.js';
import { startJob } from '../../apps/api/src/jobs/index.js';
import { run, skipDocker, testName } from './helpers/sandbox.js';

interface KubeConfigSnapshot {
  exists: boolean;
  sha256?: string;
  mtimeMs?: number;
}

function snapshotUserKubeconfig(): KubeConfigSnapshot {
  const kubeconfigPath = path.join(os.homedir(), '.kube', 'config');
  if (!fs.existsSync(kubeconfigPath)) {
    return { exists: false };
  }
  const stat = fs.statSync(kubeconfigPath);
  const sha256 = createHash('sha256').update(fs.readFileSync(kubeconfigPath)).digest('hex');
  return { exists: true, sha256, mtimeMs: stat.mtimeMs };
}

async function listKubeDojoContainers(): Promise<string[]> {
  const res = await run('docker', ['ps', '-a', '--filter', 'name=^kube-dojo-', '--format', '{{.Names}}']);
  expect(res.code, res.stderr).toBe(0);
  return res.stdout.trim().split('\n').filter(Boolean).sort();
}

describe.skipIf(skipDocker)('k8s-env integration (AC6, AC7, AC9, AC10)', () => {
  const clusterName = testName('k8s');
  const networkName = testName('kind');
  const decoyNetwork = `kind-decoy-${clusterName.slice(-6)}`;
  let tmpDir: string;
  let kubeconfigPath: string;
  let kubeconfigBefore: KubeConfigSnapshot;
  let kubeDojoBefore: string[];

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-k8s-int-'));
    kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    kubeconfigBefore = snapshotUserKubeconfig();
    kubeDojoBefore = await listKubeDojoContainers();

    const decoyRes = await run('docker', ['network', 'create', decoyNetwork]);
    expect(decoyRes.code, decoyRes.stderr).toBe(0);
  }, 30_000);

  afterAll(async () => {
    await deleteCluster(undefined, { clusterName, networkName, kubeconfigPath }).catch(() => {});
    await run('docker', ['network', 'rm', decoyNetwork]).catch(() => {});
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('creates a 3-node kind cluster on the test network, runs an offline Pod, and deletes cleanly', async () => {
    const busybox = loadImagesLock().busybox;
    expect(busybox).toBeDefined();

    const opts = {
      clusterName,
      networkName,
      kubeconfigPath,
      images: [busybox!],
    };

    const job = startJob(K8S_JOB_CREATE, `Create ${clusterName}`, makeCreateClusterRunner(opts), {
      env: 'k8s',
    });
    await job.promise;
    expect(job.state).toBe('succeeded');

    // Cluster state is running
    const state = await clusterState(opts);
    expect(state.state).toBe('running');

    // Internal kubeconfig exists with 0600 permissions
    expect(fs.existsSync(kubeconfigPath)).toBe(true);
    expect(fs.statSync(kubeconfigPath).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(kubeconfigPath, 'utf8')).toContain(`https://${clusterName}-control-plane:6443`);

    // Cluster has 3 nodes, each connected ONLY to networkName
    const expectedNodes = [
      `${clusterName}-control-plane`,
      `${clusterName}-worker`,
      `${clusterName}-worker2`,
    ];
    for (const node of expectedNodes) {
      const inspectRes = await run('docker', ['inspect', '--format', '{{json .NetworkSettings.Networks}}', node]);
      expect(inspectRes.code, inspectRes.stderr).toBe(0);
      const networks = Object.keys(JSON.parse(inspectRes.stdout) as Record<string, unknown>);
      expect(networks).toEqual([networkName]);
    }

    // Run a Pod with imagePullPolicy: Never using the imported busybox image
    const cpNode = `${clusterName}-control-plane`;
    const runPodRes = await run('docker', [
      'exec',
      cpNode,
      'kubectl',
      '--kubeconfig',
      '/etc/kubernetes/admin.conf',
      'run',
      'd5-probe',
      `--image=${busybox!.ref}`,
      '--image-pull-policy=Never',
      '--restart=Never',
      '--',
      '/bin/sh',
      '-c',
      'echo d5-ok; sleep 30',
    ]);
    expect(runPodRes.code, runPodRes.stderr).toBe(0);

    const waitRes = await run('docker', [
      'exec',
      cpNode,
      'kubectl',
      '--kubeconfig',
      '/etc/kubernetes/admin.conf',
      'wait',
      '--for=condition=Ready',
      'pod/d5-probe',
      '--timeout=60s',
    ]);
    expect(waitRes.code, waitRes.stderr).toBe(0);

    const logsRes = await run('docker', [
      'exec',
      cpNode,
      'kubectl',
      '--kubeconfig',
      '/etc/kubernetes/admin.conf',
      'logs',
      'd5-probe',
    ]);
    expect(logsRes.code, logsRes.stderr).toBe(0);
    expect(logsRes.stdout).toContain('d5-ok');

    const eventsRes = await run('docker', [
      'exec',
      cpNode,
      'kubectl',
      '--kubeconfig',
      '/etc/kubernetes/admin.conf',
      'get',
      'events',
      '--field-selector',
      'involvedObject.name=d5-probe',
      '-o',
      'jsonpath={.items[*].message}',
    ]);
    expect(eventsRes.code, eventsRes.stderr).toBe(0);
    expect(eventsRes.stdout).toContain('already present');

    // Delete removes only the test cluster and test network
    await deleteCluster(undefined, opts);

    expect(await clusterState(opts)).toEqual({ state: 'absent', imageTag: null, startedAt: null });
    expect(fs.existsSync(kubeconfigPath)).toBe(false);

    const netAfterRes = await run('docker', ['network', 'inspect', networkName]);
    expect(netAfterRes.code).not.toBe(0);

    // Decoy network, kube-dojo-* containers, and ~/.kube/config are unchanged
    const decoyAfterRes = await run('docker', ['network', 'inspect', decoyNetwork]);
    expect(decoyAfterRes.code, decoyAfterRes.stderr).toBe(0);

    expect(await listKubeDojoContainers()).toEqual(kubeDojoBefore);
    expect(snapshotUserKubeconfig()).toEqual(kubeconfigBefore);
  }, 240_000);
});
