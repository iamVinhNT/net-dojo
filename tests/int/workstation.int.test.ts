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
    CapAdd: string[] | null;
    SecurityOpt: string[] | null;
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
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-ws-int-'));
      const buildResult = await buildWorkstationImage({ dataDir: tempDir });
      expect(buildResult.tag).toMatch(/^net-dojo-workstation:[0-9a-f]{16}$/);

      const netRes = await run('docker', ['--context', 'default', 'network', 'create', network]);
      expect(netRes.code).toBe(0);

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
        baseDataDir: tempDir,
      });

      expect(await workstationState(container)).toBe('running');

      const idBeforeRes = await run('docker', ['--context', 'default', 'inspect', '--format', '{{.Id}}', container]);
      expect(idBeforeRes.code, idBeforeRes.stderr).toBe(0);
      const idBefore = idBeforeRes.stdout.trim();
      expect(idBefore).toBeTruthy();

      // AC7: calling ensureWorkstation again with the same config is a no-op (container not recreated)
      await ensureWorkstation({
        container,
        network,
        kubeconfigPath,
        imageTag: buildResult.tag,
        baseDataDir: tempDir,
      });
      const idAfterRes = await run('docker', ['--context', 'default', 'inspect', '--format', '{{.Id}}', container]);
      expect(idAfterRes.code, idAfterRes.stderr).toBe(0);
      expect(idAfterRes.stdout.trim()).toBe(idBefore);

      const inspectRes = await run('docker', ['--context', 'default', 'inspect', container]);
      expect(inspectRes.code).toBe(0);
      const [inspected] = JSON.parse(inspectRes.stdout) as [DockerInspectEntry];

      expect(inspected.Config.User).toBe('1000:1000');
      expect(inspected.HostConfig.Privileged).toBe(false);
      expect(inspected.HostConfig.ReadonlyRootfs).toBe(true);
      expect(inspected.HostConfig.CapDrop).toContain('ALL');
      expect(inspected.HostConfig.CapAdd ?? []).toEqual([]);
      expect(inspected.HostConfig.SecurityOpt).toContain('no-new-privileges');
      expect(inspected.HostConfig.NetworkMode).toBe(network);
      expect(inspected.Mounts).toHaveLength(1);
      expect(inspected.Mounts[0]).toMatchObject({
        Type: 'bind',
        Source: fs.realpathSync(kubeconfigPath),
        Destination: '/etc/net-dojo/kubeconfig',
        RW: false,
      });

      const touchDefaultRes = await run('docker', [
        '--context',
        'default',
        'exec',
        '--user',
        '1000:1000',
        container,
        'touch',
        'x',
      ]);
      expect(touchDefaultRes.code).toBe(0);

      const touchWorkRes = await run('docker', [
        '--context',
        'default',
        'exec',
        '--user',
        '1000:1000',
        container,
        'touch',
        '/home/dojo/work/x',
      ]);
      expect(touchWorkRes.code).toBe(0);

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
