import { describe, it, expect, afterAll } from 'vitest';
import { ERROR_CODES } from '@net-dojo/shared';
import {
  DindError,
  deleteDind,
  dindState,
  ensureDind,
  readImagesLock,
  resetDindWorkload,
  type DindNames,
  type PinnedImageEntry,
} from '../../apps/api/src/env/dind.js';
import { run, skipDocker, testName } from './helpers/sandbox.js';

function makeDindNames(label: string): DindNames {
  return {
    container: testName(`${label}-c`),
    network: testName(`${label}-n`),
    volume: testName(`${label}-v`),
  };
}

describe.skipIf(skipDocker)('dind-env integration (AC1, AC2, AC3, AC4)', () => {
  const createdDinds: DindNames[] = [];
  const hostDecoys: string[] = [];

  afterAll(async () => {
    for (const decoy of hostDecoys) {
      await run('docker', ['rm', '-f', decoy]).catch(() => {});
    }
    while (createdDinds.length > 0) {
      const names = createdDinds.pop()!;
      await deleteDind(names).catch(() => {});
    }
  }, 60_000);

  it(
    'creates dind matching AC1, isolates inner containers (AC2), and resets workload keeping images (AC3)',
    async () => {
      const names = makeDindNames('dind');
      createdDinds.push(names);
      const images = readImagesLock();
      const dindImage = `${images.dind!.ref}@${images.dind!.digest}`;
      const busyboxHostImage = `${images.busybox!.ref}@${images.busybox!.digest}`;
      const busyboxInnerImage = images.busybox!.ref;

      await ensureDind(names);

      const state = await dindState(names);
      expect(state.state).toBe('running');
      expect(state.imageTag).toBe(dindImage);
      expect(state.startedAt).toBeTruthy();

      // AC1: docker inspect checks
      const inspectRes = await run('docker', ['inspect', names.container]);
      expect(inspectRes.code, inspectRes.stderr).toBe(0);
      const inspected = JSON.parse(inspectRes.stdout)[0];
      expect(inspected.HostConfig.Privileged).toBe(true);
      expect(inspected.HostConfig.NetworkMode).toBe(names.network);
      expect(inspected.Config.Image).toBe(dindImage);
      expect(inspected.Mounts).toHaveLength(1);
      expect(inspected.Mounts[0].Type).toBe('volume');
      expect(inspected.Mounts[0].Name).toBe(names.volume);
      expect(inspected.Mounts[0].Destination).toBe('/var/lib/docker');

      const netInspect = await run('docker', [
        'network',
        'inspect',
        '--format',
        '{{.Internal}}',
        names.network,
      ]);
      expect(netInspect.code, netInspect.stderr).toBe(0);
      expect(netInspect.stdout.trim()).toBe('true');

      // ttyd was copied and is executable inside dind
      const ttydVer = await run('docker', ['exec', names.container, '/usr/local/bin/ttyd', '--version']);
      expect(ttydVer.code, ttydVer.stderr).toBe(0);

      // Idempotent second call is a no-op
      await ensureDind(names);

      // AC2: host decoy vs inner container isolation
      const decoyName = testName('decoy');
      hostDecoys.push(decoyName);
      const decoyRun = await run('docker', ['run', '-d', '--name', decoyName, busyboxHostImage, 'sleep', '60']);
      expect(decoyRun.code, decoyRun.stderr).toBe(0);

      const innerNet = await run('docker', [
        'exec',
        names.container,
        'docker',
        'network',
        'create',
        'inner-lab-net',
      ]);
      expect(innerNet.code, innerNet.stderr).toBe(0);

      const innerRun = await run('docker', [
        'exec',
        names.container,
        'docker',
        'run',
        '-d',
        '--name',
        'inner-box',
        '--network',
        'inner-lab-net',
        busyboxInnerImage,
        'sleep',
        '60',
      ]);
      expect(innerRun.code, innerRun.stderr).toBe(0);

      const innerPs = await run('docker', [
        'exec',
        names.container,
        'docker',
        'ps',
        '-a',
        '--format',
        '{{.Names}}',
      ]);
      expect(innerPs.code, innerPs.stderr).toBe(0);
      expect(innerPs.stdout.split(/\r?\n/)).toContain('inner-box');
      expect(innerPs.stdout).not.toContain(decoyName);

      const hostPs = await run('docker', ['ps', '-a', '--format', '{{.Names}}']);
      expect(hostPs.code, hostPs.stderr).toBe(0);
      expect(hostPs.stdout.split(/\r?\n/)).toContain(decoyName);
      expect(hostPs.stdout).not.toContain('inner-box');

      // AC3: reset removes inner containers & user networks while keeping images
      const imagesBefore = await run('docker', [
        'exec',
        names.container,
        'docker',
        'images',
        '--format',
        '{{.ID}}',
      ]);
      expect(imagesBefore.code, imagesBefore.stderr).toBe(0);

      await resetDindWorkload(names);

      const psAfter = await run('docker', ['exec', names.container, 'docker', 'ps', '-aq']);
      expect(psAfter.code, psAfter.stderr).toBe(0);
      expect(psAfter.stdout.trim()).toBe('');

      const netsAfter = await run('docker', [
        'exec',
        names.container,
        'docker',
        'network',
        'ls',
        '--format',
        '{{.Name}}',
      ]);
      expect(netsAfter.code, netsAfter.stderr).toBe(0);
      const netNames = netsAfter.stdout.split(/\r?\n/).filter(Boolean);
      expect(netNames).not.toContain('inner-lab-net');
      expect(netNames).toEqual(expect.arrayContaining(['bridge', 'host', 'none']));

      const imagesAfter = await run('docker', [
        'exec',
        names.container,
        'docker',
        'images',
        '--format',
        '{{.ID}}',
      ]);
      expect(imagesAfter.code, imagesAfter.stderr).toBe(0);
      expect(imagesAfter.stdout).toBe(imagesBefore.stdout);
    },
    120_000,
  );

  it(
    'reports error state with missing image name on preload failure (AC4)',
    async () => {
      const names = makeDindNames('dind-err');
      createdDinds.push(names);
      const baseImages = readImagesLock();
      const imagesWithMissing: Record<string, PinnedImageEntry> = {
        dind: baseImages.dind!,
        fakeMissing: {
          ref: 'docker.io/library/net-dojo-missing-test:99',
          digest: 'sha256:' + '0'.repeat(64),
          use: ['dind'],
        },
      };

      const err = await ensureDind(names, { images: imagesWithMissing }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DindError);
      expect((err as DindError).code).toBe(ERROR_CODES.IMAGE_PRELOAD_FAILED);
      expect((err as DindError).message).toContain('fakeMissing');

      const state = await dindState(names);
      expect(state.state).toBe('error');
      expect(state.error).toContain('fakeMissing');
    },
    120_000,
  );
});
