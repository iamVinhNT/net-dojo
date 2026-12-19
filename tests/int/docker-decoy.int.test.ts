import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import type { Lab } from '@net-dojo/shared';
import { run, skipDocker, sandboxImage, testName } from './helpers/sandbox.js';
import { removeContainer, removeNetwork, containerState, ForeignNameError } from '../../apps/api/src/docker/index.js';
import { deleteDind, ensureDind, type DindNames } from '../../apps/api/src/env/dind.js';
import {
  K8S_JOB_CREATE,
  deleteCluster,
  loadImagesLock,
  makeCreateClusterRunner,
} from '../../apps/api/src/env/k8s.js';
import { deleteSandbox, startSandbox } from '../../apps/api/src/env/sandbox.js';
import { buildWorkstationImage, deleteWorkstation, ensureWorkstation } from '../../apps/api/src/env/workstation.js';
import { startJob } from '../../apps/api/src/jobs/index.js';

// PRD AC5: the app's Docker helpers refuse every name they did not generate, and an owned-name
// cleanup leaves look-alike containers alone. The decoys get a random suffix, so this test can
// never hit a real Kube Dojo container; it removes only the exact names it created.

const hex = randomBytes(3).toString('hex');
const decoys = [`kube-dojo-decoy-${hex}`, `nodojo-decoy-${hex}`, `net-dojo-sandbox-decoy-${hex}`];
const owned = `net-dojo-test-decoy-${hex}`;

async function exists(name: string): Promise<boolean> {
  const r = await run('docker', ['container', 'inspect', '--format', '{{.Name}}', name]);
  return r.code === 0 && r.stdout.trim() === `/${name}`;
}

describe.skipIf(skipDocker)('Docker helpers leave foreign containers alone (decoy)', () => {
  beforeAll(async () => {
    const image = sandboxImage();
    for (const name of [...decoys, owned]) {
      const r = await run('docker', [
        'run',
        '-d',
        '--rm',
        '--name',
        name,
        '--network',
        'none',
        '--read-only',
        '--cap-drop',
        'ALL',
        image,
        '/usr/bin/sleep',
        '14400',
      ]);
      expect(r.code, r.stderr).toBe(0);
    }
  }, 60_000);

  afterAll(async () => {
    for (const name of [...decoys, owned]) await run('docker', ['rm', '-f', name]);
  });

  it('refuses to inspect, remove or remove the network of a decoy', async () => {
    for (const name of decoys) {
      await expect(containerState(name)).rejects.toBeInstanceOf(ForeignNameError);
      await expect(removeContainer(name)).rejects.toBeInstanceOf(ForeignNameError);
      await expect(removeNetwork(name)).rejects.toBeInstanceOf(ForeignNameError);
    }
  });

  it('removes its own container and leaves every decoy running', async () => {
    expect(await containerState(owned)).toBe('running');
    await removeContainer(owned);
    expect(await exists(owned)).toBe(false);
    expect(await containerState(owned)).toBe('absent');
    for (const name of decoys) expect(await exists(name), name).toBe(true);
  });
});

interface DockerInspectContainer {
  Name: string;
  Config?: {
    Labels?: Record<string, string> | null;
  };
  HostConfig: {
    Privileged: boolean;
    NetworkMode: string;
  };
  Mounts?: Array<{
    Source?: string;
    Destination?: string;
  }>;
  NetworkSettings?: {
    Networks?: Record<string, unknown>;
  };
}

function isAllowedPrivilegedNetDojoContainer(name: string): boolean {
  return (
    name === 'net-dojo-dind' ||
    name.startsWith('net-dojo-test-dind-') ||
    name.startsWith('net-dojo-k8s-') ||
    name.startsWith('net-dojo-test-k8s-')
  );
}

describe.skipIf(skipDocker)('docker inspect isolation across sandbox, dind, workstation, and kind nodes (AC6, AC22)', () => {
  const sbTargets = {
    containerName: testName('sb'),
    networkName: testName('sbnet'),
    imageTag: '',
  };
  const dindNames: DindNames = {
    container: testName('dind'),
    network: testName('dind-net'),
    volume: testName('dind-vol'),
  };
  const clusterName = testName('k8s');
  const kindNetwork = testName('kind');
  const wsContainer = testName('ws');

  let tmpDir: string | null = null;
  let kubeconfigPath = '';

  beforeAll(async () => {
    sbTargets.imageTag = sandboxImage();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-inspect-int-'));
    kubeconfigPath = path.join(tmpDir, 'kubeconfig');

    const sbLab: Lab = {
      id: 'inspect-sandbox-lab',
      title: 'Inspect sandbox test',
      module: 1,
      competencies: ['net.1.test'],
      kind: 'guided',
      level: 1,
      minutes: 5,
      env: 'sandbox',
      objectives: ['Verify sandbox isolation'],
      topology: {
        nodes: ['n1'],
        links: [],
        addresses: {},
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

    await startSandbox(sbLab, sbTargets);
    await ensureDind(dindNames);

    const busybox = loadImagesLock().busybox;
    expect(busybox).toBeDefined();
    const k8sJob = startJob(
      K8S_JOB_CREATE,
      `Create ${clusterName}`,
      makeCreateClusterRunner({
        clusterName,
        networkName: kindNetwork,
        kubeconfigPath,
        dataDir: tmpDir,
        images: [busybox!],
      }),
      { env: 'k8s' },
    );
    await k8sJob.promise;
    expect(k8sJob.state).toBe('succeeded');

    const wsBuild = await buildWorkstationImage({ dataDir: tmpDir });
    await ensureWorkstation({
      container: wsContainer,
      network: kindNetwork,
      kubeconfigPath,
      imageTag: wsBuild.tag,
      baseDataDir: tmpDir,
    });
  }, 15 * 60_000);

  afterAll(async () => {
    await deleteWorkstation(wsContainer).catch(() => {});
    if (tmpDir) {
      await deleteCluster(undefined, {
        clusterName,
        networkName: kindNetwork,
        kubeconfigPath,
        dataDir: tmpDir,
      }).catch(() => {});
    }
    await deleteDind(dindNames).catch(() => {});
    await deleteSandbox(sbTargets).catch(() => {});
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('enforces Privileged, no Docker socket mount, and no host network over all net-dojo-* containers', async () => {
    const psRes = await run('docker', ['ps', '-a', '--format', '{{.Names}}']);
    expect(psRes.code, psRes.stderr).toBe(0);
    const netDojoContainers = psRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((name) => name.startsWith('net-dojo-'));

    expect(netDojoContainers).toEqual(
      expect.arrayContaining([
        sbTargets.containerName,
        dindNames.container,
        wsContainer,
        `${clusterName}-control-plane`,
        `${clusterName}-worker`,
        `${clusterName}-worker2`,
      ]),
    );

    const inspectRes = await run('docker', ['inspect', ...netDojoContainers]);
    expect(inspectRes.code, inspectRes.stderr).toBe(0);
    const inspected = JSON.parse(inspectRes.stdout) as DockerInspectContainer[];

    for (const c of inspected) {
      const name = c.Name.replace(/^\//, '');
      expect(c.HostConfig.Privileged, name).toBe(isAllowedPrivilegedNetDojoContainer(name));
      if (c.HostConfig.Privileged && (name.startsWith('net-dojo-k8s-') || name.startsWith('net-dojo-test-k8s-'))) {
        const label = c.Config?.Labels?.['io.x-k8s.kind.cluster'];
        if (name.startsWith(`${clusterName}-`)) {
          expect(label, `${name} kind cluster label`).toBe(clusterName);
        } else {
          expect(label, `${name} kind cluster label`).toBeTruthy();
        }
      }
      expect(c.HostConfig.NetworkMode, name).not.toBe('host');
      const networks = Object.keys(c.NetworkSettings?.Networks ?? {});
      expect(networks, name).not.toContain('host');
      expect(networks, `${name} must not attach to shared kind network`).not.toContain('kind');
      for (const mount of c.Mounts ?? []) {
        expect(mount.Source ?? '', `${name} mount source`).not.toContain('docker.sock');
        expect(mount.Destination ?? '', `${name} mount destination`).not.toContain('docker.sock');
      }
    }
  });
});
