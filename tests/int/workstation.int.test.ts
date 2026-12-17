import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { removeNetwork } from '../../apps/api/src/docker/index.js';
import {
  buildWorkstationImage,
  deleteWorkstation,
  ensureWorkstation,
  workstationState,
} from '../../apps/api/src/env/workstation.js';
import { run, skipDocker, testName } from './helpers/sandbox.js';

interface DockerInspectEntry {
  Config: {
    User: string;
  };
  HostConfig: {
    Privileged: boolean;
    ReadonlyRootfs: boolean;
    CapDrop: string[] | null;
    NetworkMode: string;
  };
  Mounts: Array<{
    Type: string;
    Source: string;
    Destination: string;
    RW: boolean;
  }>;
}

describe.skipIf(skipDocker)('workstation integration (AC8)', () => {
  const container = testName('ws');
  const network = testName('kind');
  let tempDir: string | null = null;

  afterAll(async () => {
    await deleteWorkstation(container).catch(() => {});
    await removeNetwork(network).catch(() => {});
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it(
    'builds the workstation image, runs with AC8 isolation, and provides kubectl and timeout',
    async () => {
      const buildResult = await buildWorkstationImage();
      expect(buildResult.tag).toMatch(/^net-dojo-workstation:[0-9a-f]{16}$/);

      const netRes = await run('docker', ['--context', 'default', 'network', 'create', network]);
      expect(netRes.code).toBe(0);

      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-ws-int-'));
      const kubeconfigPath = path.join(tempDir, 'kubeconfig');
      fs.writeFileSync(
        kubeconfigPath,
        [
          'apiVersion: v1',
          'kind: Config',
          'clusters: []',
          'contexts: []',
          'users: []',
          '',
        ].join('\n'),
        { mode: 0o600 },
      );

      await ensureWorkstation({
        container,
        network,
        kubeconfigPath,
        imageTag: buildResult.tag,
      });

      expect(await workstationState(container)).toBe('running');

      const inspectRes = await run('docker', ['--context', 'default', 'inspect', container]);
      expect(inspectRes.code).toBe(0);
      const [inspected] = JSON.parse(inspectRes.stdout) as [DockerInspectEntry];

      expect(inspected.Config.User).toBe('1000:1000');
      expect(inspected.HostConfig.Privileged).toBe(false);
      expect(inspected.HostConfig.ReadonlyRootfs).toBe(true);
      expect(inspected.HostConfig.CapDrop).toContain('ALL');
      expect(inspected.HostConfig.NetworkMode).toBe(network);
      expect(inspected.Mounts).toHaveLength(1);
      expect(inspected.Mounts[0]).toMatchObject({
        Type: 'bind',
        Destination: '/etc/net-dojo/kubeconfig',
        RW: false,
      });

      const kubectlRes = await run('docker', [
        '--context',
        'default',
        'exec',
        '--user',
        '1000:1000',
        container,
        '/usr/local/bin/kubectl',
        'version',
        '--client',
      ]);
      expect(kubectlRes.code).toBe(0);
      expect(kubectlRes.stdout).toMatch(/Client Version/i);

      const timeoutRes = await run('docker', [
        '--context',
        'default',
        'exec',
        '--user',
        '1000:1000',
        container,
        'test',
        '-x',
        '/usr/bin/timeout',
      ]);
      expect(timeoutRes.code).toBe(0);
    },
    15 * 60_000,
  );
});
