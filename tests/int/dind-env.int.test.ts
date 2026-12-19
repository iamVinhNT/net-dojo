import { describe, it, expect, afterAll } from 'vitest';
import { ERROR_CODES } from '@net-dojo/shared';
import { removeContainer } from '../../apps/api/src/docker/index.js';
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
  const hostDecoyNets: string[] = [];

  afterAll(async () => {
    for (const decoy of hostDecoys) {
      await run('docker', ['rm', '-f', decoy]).catch(() => {});
    }
    for (const decoyNet of hostDecoyNets) {
      await run('docker', ['network', 'rm', decoyNet]).catch(() => {});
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

      const expectedDindRefs = Object.values(images)
        .filter((e) => e.use.includes('dind'))
        .map((e) => `${e.ref}@${e.digest}`)
        .sort();
      const firstSaved: string[] = [];
      await ensureDind(names, { onPreloadSave: (ref) => firstSaved.push(ref) });
      expect([...firstSaved].sort()).toEqual(expectedDindRefs);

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

      // Remove the ready marker so dindState drops to `creating` and ensureDind walks the preload path
      const rmMarker = await run('docker', ['exec', names.container, 'rm', '-f', '/etc/net-dojo-ready']);
      expect(rmMarker.code, rmMarker.stderr).toBe(0);
      expect((await dindState(names)).state).toBe('creating');

      // Second call walks preload, skips docker save (cache hit), and restores `running`
      const secondSaved: string[] = [];
      await ensureDind(names, { onPreloadSave: (ref) => secondSaved.push(ref) });
      expect(secondSaved).toEqual([]);
      expect((await dindState(names)).state).toBe('running');

      // Verify inside dind whether `docker image inspect --format {{.Id}}` equals pinned digest
      for (const [key, entry] of Object.entries(images)) {
        if (!entry.use.includes('dind')) continue;
        const idRes = await run('docker', [
          'exec',
          names.container,
          'docker',
          'image',
          'inspect',
          '--format',
          '{{.Id}}',
          entry.ref,
        ]);
        expect(idRes.code, `${key}: ${idRes.stderr}`).toBe(0);
        const actualId = idRes.stdout.trim();
        console.log(`[dind-digest] ${key} (${entry.ref}): Id=${actualId} pinned=${entry.digest}`);
        expect(actualId, `${key} Id inside dind must match pinned digest`).toBe(entry.digest);
      }

      // AC2: host decoy container & network vs inner container & network isolation
      const decoyName = testName('decoy');
      hostDecoys.push(decoyName);
      const decoyRun = await run('docker', ['run', '-d', '--rm', '--network', 'none', '--name', decoyName, busyboxHostImage, 'sleep', '14400']);
      expect(decoyRun.code, decoyRun.stderr).toBe(0);

      const decoyNet = testName('decoy-net');
      hostDecoyNets.push(decoyNet);
      const decoyNetRes = await run('docker', ['network', 'create', '--internal', decoyNet]);
      expect(decoyNetRes.code, decoyNetRes.stderr).toBe(0);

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

      const innerNets = await run('docker', [
        'exec',
        names.container,
        'docker',
        'network',
        'ls',
        '--format',
        '{{.Name}}',
      ]);
      expect(innerNets.code, innerNets.stderr).toBe(0);
      expect(innerNets.stdout.split(/\r?\n/)).toContain('inner-lab-net');
      expect(innerNets.stdout).not.toContain(decoyNet);

      const hostNets = await run('docker', ['network', 'ls', '--format', '{{.Name}}']);
      expect(hostNets.code, hostNets.stderr).toBe(0);
      expect(hostNets.stdout.split(/\r?\n/)).toContain(decoyNet);
      expect(hostNets.stdout).not.toContain('inner-lab-net');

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

  it(
    'recovers to running with ttyd after a partial failure (readyTimeoutMs: 1)',
    async () => {
      const names = makeDindNames('dind-retry');
      createdDinds.push(names);

      await expect(ensureDind(names, { readyTimeoutMs: 1 })).rejects.toThrow(/Timed out/);
      const errState = await dindState(names);
      expect(errState.state).toBe('error');

      await ensureDind(names);
      const okState = await dindState(names);
      expect(okState.state).toBe('running');

      const ttydCheck = await run('docker', ['exec', names.container, 'ls', '/usr/local/bin/ttyd']);
      expect(ttydCheck.code, ttydCheck.stderr).toBe(0);
    },
    120_000,
  );

  it(
    'does not reload images when cache volume is kept across container recreation (AC4)',
    async () => {
      const names = makeDindNames('dind-cache');
      createdDinds.push(names);

      const firstSaved: string[] = [];
      await ensureDind(names, { onPreloadSave: (ref) => firstSaved.push(ref) });
      expect(firstSaved.length).toBeGreaterThan(0);

      // Remove only the container, keeping the cache volume intact
      await removeContainer(names.container);

      const secondSaved: string[] = [];
      await ensureDind(names, { onPreloadSave: (ref) => secondSaved.push(ref) });
      expect(secondSaved).toEqual([]);
      expect((await dindState(names)).state).toBe('running');
    },
    120_000,
  );
});
