import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ERROR_CODES } from '@net-dojo/shared';
import {
  ForeignNameError,
  ProcessError,
  resetDockerRunner,
  setDockerRunner,
  type DockerRunner,
} from '../src/docker/index.js';
import {
  DEFAULT_DIND_NAMES,
  DindError,
  deleteDind,
  dindState,
  ensureDind,
  resetDindWorkload,
  type PinnedImageEntry,
} from '../src/env/dind.js';
import { pinnedTtyd } from '../src/env/ttyd.js';

interface RecordedCall {
  cmd: string;
  args: string[];
}

const sha256Hex = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

describe('env/ttyd (pinnedTtyd)', () => {
  const origDataDir = process.env.NET_DOJO_DATA_DIR;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-ttyd-test-'));
    process.env.NET_DOJO_DATA_DIR = path.join(tmpDir, 'data');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (origDataDir === undefined) {
      delete process.env.NET_DOJO_DATA_DIR;
    } else {
      process.env.NET_DOJO_DATA_DIR = origDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects a downloaded binary with wrong sha256 and leaves no cached file', async () => {
    const ctxDir = path.join(tmpDir, 'ctx');
    fs.mkdirSync(ctxDir, { recursive: true });
    const want = 'a'.repeat(64);
    fs.writeFileSync(path.join(ctxDir, 'ttyd.sha256'), `${want}  https://example.test/ttyd\n`);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(Buffer.from('bad-binary'), { status: 200 })),
    );

    await expect(pinnedTtyd(ctxDir)).rejects.toThrow(/sha256 mismatch/);
    expect(fs.existsSync(path.join(tmpDir, 'data', 'bin', `ttyd-${want.slice(0, 12)}`))).toBe(false);
  });

  it('reuses cached binary when sha256 matches without fetching', async () => {
    const ctxDir = path.join(tmpDir, 'ctx');
    fs.mkdirSync(ctxDir, { recursive: true });
    const payload = Buffer.from('valid-ttyd-binary');
    const want = sha256Hex(payload);
    fs.writeFileSync(path.join(ctxDir, 'ttyd.sha256'), `${want}  https://example.test/ttyd\n`);

    const binPath = path.join(tmpDir, 'data', 'bin');
    fs.mkdirSync(binPath, { recursive: true });
    fs.writeFileSync(path.join(binPath, `ttyd-${want.slice(0, 12)}`), payload);

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const got = await pinnedTtyd(ctxDir);
    expect(got.equals(payload)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('env/dind', () => {
  const origDataDir = process.env.NET_DOJO_DATA_DIR;
  let tmpDir: string;
  let ttydContext: string;
  let calls: RecordedCall[];

  const sampleImages: Record<string, PinnedImageEntry> = {
    dind: {
      ref: 'docker.io/library/docker:29-dind',
      digest: 'sha256:ff6bd2b68a433ad63bb88db1db2087d0e6d1a5a913b3ca42dfe3cb3bd6475881',
      use: ['host'],
    },
    busybox: {
      ref: 'docker.io/library/busybox:1.37',
      digest: 'sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec',
      use: ['dind', 'kind'],
    },
  };

  beforeEach(() => {
    calls = [];
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-dind-test-'));
    const dataPath = path.join(tmpDir, 'data');
    process.env.NET_DOJO_DATA_DIR = dataPath;

    // Seed valid cached ttyd in temp dataDir so ensureDind does not hit the network.
    ttydContext = path.join(tmpDir, 'ctx');
    fs.mkdirSync(ttydContext, { recursive: true });
    const ttydPayload = Buffer.from('#!/bin/sh\necho ttyd\n');
    const want = sha256Hex(ttydPayload);
    fs.writeFileSync(path.join(ttydContext, 'ttyd.sha256'), `${want}  https://example.test/ttyd\n`);
    fs.mkdirSync(path.join(dataPath, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dataPath, 'bin', `ttyd-${want.slice(0, 12)}`), ttydPayload);
  });

  afterEach(async () => {
    await deleteDind(DEFAULT_DIND_NAMES).catch(() => {});
    resetDockerRunner();
    vi.unstubAllGlobals();
    if (origDataDir === undefined) {
      delete process.env.NET_DOJO_DATA_DIR;
    } else {
      process.env.NET_DOJO_DATA_DIR = origDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function installFakeDocker(
    handler?: (args: string[]) => { stdout?: string; stderr?: string; exitCode?: number },
  ) {
    const runner: DockerRunner = async (cmd, args) => {
      calls.push({ cmd, args });
      const res = handler?.(args);
      const exitCode = res?.exitCode ?? 0;
      if (exitCode !== 0) {
        throw new ProcessError(
          `docker exited with code ${exitCode}`,
          exitCode,
          res?.stdout ?? '',
          res?.stderr ?? '',
        );
      }
      return { stdout: res?.stdout ?? '', stderr: res?.stderr ?? '', exitCode: 0 };
    };
    setDockerRunner(runner);
  }

  it('refuses foreign names before making any docker call', async () => {
    installFakeDocker();

    for (const bad of [
      { container: 'kube-dojo-dind' },
      { network: 'kind' },
      { volume: 'other-cache' },
    ]) {
      await expect(dindState(bad)).rejects.toThrow(ForeignNameError);
      await expect(ensureDind(bad, { images: sampleImages, ttydContext })).rejects.toThrow(
        ForeignNameError,
      );
      await expect(resetDindWorkload(bad)).rejects.toThrow(ForeignNameError);
      await expect(deleteDind(bad)).rejects.toThrow(ForeignNameError);
    }

    expect(calls).toEqual([]);
  });

  it('creates network, volume, privileged container, copies ttyd, and preloads dind images without prune', async () => {
    let created = false;
    let imageLoaded = false;
    installFakeDocker((args) => {
      const sub = args.slice(2); // strip --context default
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (!created) {
          return { exitCode: 1, stderr: 'Error: No such container: net-dojo-dind' };
        }
        if (sub[2] === '--format') {
          return {
            stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
          };
        }
        return {
          stdout: JSON.stringify([
            {
              Config: { Image: `${sampleImages.dind!.ref}@${sampleImages.dind!.digest}` },
              HostConfig: { Privileged: true, NetworkMode: 'net-dojo-dind-net' },
              Mounts: [{ Type: 'volume', Name: 'net-dojo-dind-cache', Destination: '/var/lib/docker' }],
            },
          ]),
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return created
          ? { stdout: 'net-dojo-dind-net\ttrue\n' }
          : { exitCode: 1, stderr: 'Error: No such network: net-dojo-dind-net' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error: No such volume: net-dojo-dind-cache' };
      }
      if (sub[0] === 'run') {
        created = true;
        return { stdout: 'cid123\n' };
      }
      if (
        sub[0] === 'exec' &&
        sub[2] === 'docker' &&
        sub[3] === 'image' &&
        sub[4] === 'inspect'
      ) {
        return imageLoaded
          ? { stdout: `${sampleImages.busybox!.digest}\n` }
          : { exitCode: 1, stderr: 'Error: No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        imageLoaded = true;
        return { stdout: `Loaded image ID: ${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });

    const subArgvs = calls.map((c) => c.args.slice(2));

    // Every argv must never contain prune
    for (const argv of subArgvs) {
      expect(argv).not.toContain('prune');
    }

    // 1. internal network create
    expect(subArgvs).toContainEqual(['network', 'create', '--internal', 'net-dojo-dind-net']);
    // 2. volume create
    expect(subArgvs).toContainEqual(['volume', 'create', 'net-dojo-dind-cache']);
    // 3. docker run with privileged, internal network, volume, pinned digest, no socket/host mount
    const runArgv = subArgvs.find((a) => a[0] === 'run');
    expect(runArgv).toBeDefined();
    expect(runArgv).toContain('--privileged');
    expect(runArgv).toContain('--network');
    expect(runArgv![runArgv!.indexOf('--network') + 1]).toBe('net-dojo-dind-net');
    expect(runArgv).toContain('net-dojo-dind-cache:/var/lib/docker');
    expect(runArgv![runArgv!.length - 1]).toBe(
      `${sampleImages.dind!.ref}@${sampleImages.dind!.digest}`,
    );
    expect(runArgv!.join(' ')).not.toContain('docker.sock');
    expect(runArgv).not.toContain('host');
    // 4. docker info readiness check
    expect(subArgvs).toContainEqual(['exec', 'net-dojo-dind', 'docker', 'info']);
    // 5. docker cp ttyd
    const cpTtyd = subArgvs.find(
      (a) => a[0] === 'cp' && a[2] === 'net-dojo-dind:/usr/local/bin/ttyd',
    );
    expect(cpTtyd).toBeDefined();
    // 6. preload busybox: save + cp + load
    const busyboxRef = `${sampleImages.busybox!.ref}@${sampleImages.busybox!.digest}`;
    const saveArgv = subArgvs.find((a) => a[0] === 'save' && a[3] === busyboxRef);
    expect(saveArgv).toBeDefined();
    expect(saveArgv![1]).toBe('-o');
    expect(subArgvs).toContainEqual([
      'exec',
      'net-dojo-dind',
      'docker',
      'load',
      '-i',
      '/net-dojo-preload.tar',
    ]);

    // Second ensureDind is a no-op when running (state inspect + ready marker + image check + drift check)
    calls = [];
    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    expect(calls.some((c) => c.args.slice(2)[0] === 'run')).toBe(false);
    expect(calls.some((c) => c.args.slice(2)[0] === 'save')).toBe(false);
    expect(calls[0]!.args.slice(2, 4)).toEqual(['container', 'inspect']);
    expect(calls[1]!.args.slice(2)).toEqual(['exec', 'net-dojo-dind', 'test', '-f', '/etc/net-dojo-ready']);
    expect(calls[2]!.args.slice(2)).toEqual([
      'exec',
      'net-dojo-dind',
      'docker',
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      sampleImages.busybox!.ref,
    ]);
  });

  it('creates nothing when ttyd sha256 mismatches and throws TOOL_CHECKSUM_MISMATCH', async () => {
    // Delete cached valid ttyd and stub fetch with wrong bytes
    fs.rmSync(path.join(tmpDir, 'data', 'bin'), { recursive: true, force: true });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(Buffer.from('tampered-ttyd'), { status: 200 })),
    );

    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error: No such container: net-dojo-dind' };
      }
      return { stdout: '' };
    });

    await expect(
      ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext }),
    ).rejects.toMatchObject({
      name: 'DindError',
      code: ERROR_CODES.TOOL_CHECKSUM_MISMATCH,
    });

    // Only the initial container inspect ran; no network, volume or container was created.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args.slice(2, 4)).toEqual(['container', 'inspect']);
  });

  it('sets state to error with image name and IMAGE_PRELOAD_FAILED when preload fails', async () => {
    let created = false;
    let busyboxLoaded = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (!created) {
          return { exitCode: 1, stderr: 'Error: No such container: net-dojo-dind' };
        }
        return {
          stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error: No such network' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error: No such volume' };
      }
      if (sub[0] === 'run') {
        created = true;
        return { stdout: 'cid123\n' };
      }
      if (
        sub[0] === 'exec' &&
        sub[2] === 'docker' &&
        sub[3] === 'image' &&
        sub[4] === 'inspect'
      ) {
        return busyboxLoaded && sub[7] === sampleImages.busybox!.ref
          ? { stdout: 'sha256:abc\n' }
          : { exitCode: 1, stderr: 'No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        busyboxLoaded = true;
        return { stdout: 'Loaded image ID: sha256:abc\n' };
      }
      if (sub[0] === 'save' && sub[3]?.includes('does-not-exist')) {
        return { exitCode: 1, stderr: 'No such image: missing-img' };
      }
      return { stdout: '' };
    });

    const badImages: Record<string, PinnedImageEntry> = {
      ...sampleImages,
      missingTest: {
        ref: 'docker.io/library/does-not-exist:99',
        digest: 'sha256:' + '0'.repeat(64),
        use: ['dind'],
      },
    };

    const err = await ensureDind(DEFAULT_DIND_NAMES, {
      images: badImages,
      ttydContext,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DindError);
    expect((err as DindError).code).toBe(ERROR_CODES.IMAGE_PRELOAD_FAILED);
    expect((err as DindError).message).toContain('missingTest');

    const state = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(state.state).toBe('error');
    expect(state.error).toContain('missingTest');
  });

  it('sets error state on partial failure (e.g. readyTimeoutMs) and completes on retry', async () => {
    let created = false;
    let readyMarker = false;
    let imageLoaded = false;
    let infoCalls = 0;

    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (!created) return { exitCode: 1, stderr: 'No such container' };
        if (sub[2] === '--format') {
          return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
        }
        return {
          stdout: JSON.stringify([
            {
              Config: { Image: `${sampleImages.dind!.ref}@${sampleImages.dind!.digest}` },
              HostConfig: { Privileged: true, NetworkMode: 'net-dojo-dind-net' },
              Mounts: [{ Type: 'volume', Name: 'net-dojo-dind-cache', Destination: '/var/lib/docker' }],
            },
          ]),
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return created ? { stdout: 'net-dojo-dind-net\ttrue\n' } : { exitCode: 1, stderr: 'No such network' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') return { exitCode: 1, stderr: 'No such volume' };
      if (sub[0] === 'run') {
        created = true;
        return { stdout: 'cid123\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'test' && sub[3] === '-f' && sub[4] === '/etc/net-dojo-ready') {
        return readyMarker ? { stdout: '' } : { exitCode: 1, stderr: '' };
      }
      if (sub[0] === 'exec' && sub[2] === 'touch' && sub[3] === '/etc/net-dojo-ready') {
        readyMarker = true;
        return { stdout: '' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'info') {
        infoCalls++;
        if (infoCalls <= 2) return { exitCode: 1, stderr: 'daemon not ready yet' };
        return { stdout: 'Server Version: 29\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return imageLoaded ? { stdout: `${sampleImages.busybox!.digest}\n` } : { exitCode: 1, stderr: 'No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        imageLoaded = true;
        return { stdout: `Loaded image ID: ${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await expect(
      ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext, readyTimeoutMs: 1 }),
    ).rejects.toThrow(/Timed out/);

    const errState = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(errState.state).toBe('error');
    expect(errState.error).toContain('Timed out');

    // Second ensureDind completes setup and writes ready marker
    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    const okState = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(okState.state).toBe('running');
  });

  it('reports creating when container runs without ready marker and completes on ensureDind', async () => {
    let readyMarker = false;
    let imageLoaded = false;

    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
      }
      if (sub[0] === 'exec' && sub[2] === 'test' && sub[3] === '-f' && sub[4] === '/etc/net-dojo-ready') {
        return readyMarker ? { stdout: '' } : { exitCode: 1, stderr: '' };
      }
      if (sub[0] === 'exec' && sub[2] === 'touch' && sub[3] === '/etc/net-dojo-ready') {
        readyMarker = true;
        return { stdout: '' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return imageLoaded ? { stdout: `${sampleImages.busybox!.digest}\n` } : { exitCode: 1, stderr: 'No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        imageLoaded = true;
        return { stdout: `Loaded image ID: ${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    const before = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(before.state).toBe('creating');

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    const after = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(after.state).toBe('running');
    expect(calls.some((c) => c.args.includes('cp') && c.args.includes('net-dojo-dind:/usr/local/bin/ttyd'))).toBe(true);
  });

  it('throws IMAGE_PRELOAD_FAILED if image is still untagged/missing after docker load', async () => {
    let created = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (!created) return { exitCode: 1, stderr: 'No such container' };
        if (sub[2] === '--format') {
          return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
        }
        return {
          stdout: JSON.stringify([
            {
              Config: { Image: `${sampleImages.dind!.ref}@${sampleImages.dind!.digest}` },
              HostConfig: { Privileged: true, NetworkMode: 'net-dojo-dind-net' },
              Mounts: [{ Type: 'volume', Name: 'net-dojo-dind-cache', Destination: '/var/lib/docker' }],
            },
          ]),
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return created ? { stdout: 'net-dojo-dind-net\ttrue\n' } : { exitCode: 1, stderr: 'No such network' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') return { exitCode: 1, stderr: 'No such volume' };
      if (sub[0] === 'run') {
        created = true;
        return { stdout: 'cid123\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { exitCode: 1, stderr: 'No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        return { stdout: 'unrecognized output\n' };
      }
      return { stdout: '' };
    });

    await expect(
      ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext }),
    ).rejects.toMatchObject({
      name: 'DindError',
      code: ERROR_CODES.IMAGE_PRELOAD_FAILED,
    });
  });

  it('serializes concurrent ensureDind calls for the same container name', async () => {
    let created = false;
    let readyMarker = false;
    let imageLoaded = false;
    let runCount = 0;

    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (!created) return { exitCode: 1, stderr: 'No such container' };
        if (sub[2] === '--format') {
          return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
        }
        return {
          stdout: JSON.stringify([
            {
              Config: { Image: `${sampleImages.dind!.ref}@${sampleImages.dind!.digest}` },
              HostConfig: { Privileged: true, NetworkMode: 'net-dojo-dind-net' },
              Mounts: [{ Type: 'volume', Name: 'net-dojo-dind-cache', Destination: '/var/lib/docker' }],
            },
          ]),
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return created ? { stdout: 'net-dojo-dind-net\ttrue\n' } : { exitCode: 1, stderr: 'No such network' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') return { exitCode: 1, stderr: 'No such volume' };
      if (sub[0] === 'run') {
        runCount++;
        created = true;
        return { stdout: 'cid123\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'test' && sub[3] === '-f' && sub[4] === '/etc/net-dojo-ready') {
        return readyMarker ? { stdout: '' } : { exitCode: 1, stderr: '' };
      }
      if (sub[0] === 'exec' && sub[2] === 'touch' && sub[3] === '/etc/net-dojo-ready') {
        readyMarker = true;
        return { stdout: '' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return imageLoaded ? { stdout: `${sampleImages.busybox!.digest}\n` } : { exitCode: 1, stderr: 'No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        imageLoaded = true;
        return { stdout: `Loaded image ID: ${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await Promise.all([
      ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext }),
      ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext }),
    ]);

    expect(runCount).toBe(1);
  });

  it('reports creating when ready marker exists but a pinned image is missing, and reloads on ensureDind', async () => {
    let imageLoaded = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
      }
      if (sub[0] === 'image' && sub[1] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return imageLoaded ? { stdout: `${sampleImages.busybox!.digest}\n` } : { exitCode: 1, stderr: 'No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        imageLoaded = true;
        return { stdout: `Loaded image ID: ${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    const state = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(state.state).toBe('creating');

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    expect(imageLoaded).toBe(true);
    const ok = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(ok.state).toBe('running');
  });

  it('reloads and retags when dind image Id mismatches the host pinned image Id', async () => {
    let dindId = 'sha256:wrongid';
    let saved = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
      }
      if (sub[0] === 'exec' && sub[2] === 'test' && sub[3] === '-f') {
        return { exitCode: 1, stderr: '' };
      }
      if (sub[0] === 'image' && sub[1] === 'inspect') {
        return { stdout: 'sha256:expectedid\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: `${dindId}\n` };
      }
      if (sub[0] === 'save') {
        saved = true;
        return { stdout: '' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        dindId = 'sha256:expectedid';
        return { stdout: 'Loaded image ID: sha256:expectedid\n' };
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    expect(saved).toBe(true);
  });

  it('does not map ENOENT or malformed ttyd.sha256 to TOOL_CHECKSUM_MISMATCH', async () => {
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'No such container' };
      }
      return { stdout: '' };
    });

    const missingCtx = path.join(tmpDir, 'missing-ctx');
    const enoentErr = await ensureDind(DEFAULT_DIND_NAMES, {
      images: sampleImages,
      ttydContext: missingCtx,
    }).catch((e: unknown) => e);
    expect(enoentErr).not.toBeInstanceOf(DindError);

    const badCtx = path.join(tmpDir, 'bad-ctx');
    fs.mkdirSync(badCtx, { recursive: true });
    fs.writeFileSync(path.join(badCtx, 'ttyd.sha256'), 'not-a-valid-pin\n');
    const malformedErr = await ensureDind(DEFAULT_DIND_NAMES, {
      images: sampleImages,
      ttydContext: badCtx,
    }).catch((e: unknown) => e);
    expect(malformedErr).not.toBeInstanceOf(DindError);
  });

  it('deletes and recreates a stopped container when its config has drifted', async () => {
    let recreated = false;
    let imageLoaded = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (sub.includes('{{.Name}} {{.State.Running}}')) {
          return { stdout: `/net-dojo-dind ${recreated ? 'true' : 'false'}\n` };
        }
        if (sub[2] === '--format') {
          return {
            stdout: `/net-dojo-dind\t${recreated ? 'true' : 'false'}\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
          };
        }
        return {
          stdout: JSON.stringify([
            {
              Config: { Image: `${sampleImages.dind!.ref}@${sampleImages.dind!.digest}` },
              HostConfig: { Privileged: false, NetworkMode: 'net-dojo-dind-net' },
              Mounts: [{ Type: 'volume', Name: 'net-dojo-dind-cache', Destination: '/var/lib/docker' }],
            },
          ]),
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-net\ttrue\n' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-cache\n' };
      }
      if (sub[0] === 'run') {
        recreated = true;
        return { stdout: 'cid-new\n' };
      }
      if (sub[0] === 'image' && sub[1] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return imageLoaded ? { stdout: `${sampleImages.busybox!.digest}\n` } : { exitCode: 1, stderr: 'No such image' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'load') {
        imageLoaded = true;
        return { stdout: `Loaded image ID: ${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    const subArgvs = calls.map((c) => c.args.slice(2));
    expect(subArgvs).toContainEqual(['container', 'rm', '--force', 'net-dojo-dind']);
    expect(subArgvs.some((a) => a[0] === 'run')).toBe(true);
    expect(subArgvs.some((a) => a[0] === 'start')).toBe(false);
  });

  it('resetDindWorkload removes inner containers and non-default networks by ID without prune even if named prune', async () => {
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'ps') {
        return { stdout: 'aabbccddeeff\n--force\n112233445566\nnot-a-hex-id\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'network' && sub[4] === 'ls') {
        return {
          stdout: [
            '000000000000\tbridge',
            '111111111111\thost',
            '222222222222\tnone',
            'prune\tevil',
            '333333333333\tprune',
            '444444444444\tlab-net-2',
          ].join('\n'),
        };
      }
      return { stdout: '' };
    });

    await resetDindWorkload(DEFAULT_DIND_NAMES);

    const subArgvs = calls.map((c) => c.args.slice(2));
    for (const argv of subArgvs) {
      expect(argv).not.toContain('prune');
      expect(argv).not.toContain('--force');
      expect(argv).not.toContain('not-a-hex-id');
    }
    expect(subArgvs).toContainEqual([
      'exec',
      'net-dojo-dind',
      'docker',
      'rm',
      '-f',
      'aabbccddeeff',
      '112233445566',
    ]);
    expect(subArgvs).toContainEqual([
      'exec',
      'net-dojo-dind',
      'docker',
      'network',
      'rm',
      '333333333333',
      '444444444444',
    ]);
  });

  it('hasAllDindImages reports creating when dind image Id differs from pinned digest', async () => {
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: 'sha256:0000000000000000000000000000000000000000000000000000000000000000\n' };
      }
      return { stdout: '' };
    });

    const state = await dindState(DEFAULT_DIND_NAMES, { images: sampleImages });
    expect(state.state).toBe('creating');
  });

  it('skips docker save when dind cache already holds the pinned digest even offline', async () => {
    let saveCalled = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n` };
      }
      if (sub[0] === 'exec' && sub[2] === 'test' && sub[3] === '-f') {
        return { exitCode: 1, stderr: '' };
      }
      if (sub[0] === 'image' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'No such image on host (offline)' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      if (sub[0] === 'save') {
        saveCalled = true;
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, {
      images: sampleImages,
      ttydContext,
      onPreloadSave: () => {
        saveCalled = true;
      },
    });
    expect(saveCalled).toBe(false);
  });

  it('recreates a running container when its config has drifted', async () => {
    let recreated = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (sub.includes('{{.Name}} {{.State.Running}}')) {
          return { stdout: '/net-dojo-dind true\n' };
        }
        if (sub[2] === '--format') {
          return {
            stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
          };
        }
        return {
          stdout: JSON.stringify([
            {
              Config: { Image: `${sampleImages.dind!.ref}@${sampleImages.dind!.digest}` },
              HostConfig: { Privileged: recreated, NetworkMode: 'net-dojo-dind-net' },
              Mounts: [{ Type: 'volume', Name: 'net-dojo-dind-cache', Destination: '/var/lib/docker' }],
            },
          ]),
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-net\ttrue\n' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-cache\n' };
      }
      if (sub[0] === 'run') {
        recreated = true;
        return { stdout: 'cid-recreated\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    const subArgvs = calls.map((c) => c.args.slice(2));
    expect(subArgvs).toContainEqual(['container', 'rm', '--force', 'net-dojo-dind']);
    expect(subArgvs.some((a) => a[0] === 'run')).toBe(true);
  });

  it('does NOT recreate a running dind container when config inspect fails or times out', async () => {
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (sub[2] === '--format') {
          return {
            stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
          };
        }
        return { exitCode: 1, stderr: 'docker inspect timed out' };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-net\ttrue\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    const subArgvs = calls.map((c) => c.args.slice(2));
    expect(subArgvs.some((a) => a[0] === 'container' && a[1] === 'rm')).toBe(false);
    expect(subArgvs.some((a) => a[0] === 'run')).toBe(false);
  });

  it('recreates a stopped dind container when its internal network was removed', async () => {
    let networkRecreated = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (sub.includes('{{.Name}} {{.State.Running}}')) {
          return { stdout: `/net-dojo-dind ${networkRecreated ? 'true' : 'false'}\n` };
        }
        return {
          stdout: `/net-dojo-dind\t${networkRecreated ? 'true' : 'false'}\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return networkRecreated
          ? { stdout: 'net-dojo-dind-net\ttrue\n' }
          : { exitCode: 1, stderr: 'Error: No such network: net-dojo-dind-net' };
      }
      if (sub[0] === 'network' && sub[1] === 'create') {
        networkRecreated = true;
        return { stdout: 'net-id\n' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-cache\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    const subArgvs = calls.map((c) => c.args.slice(2));
    expect(subArgvs).toContainEqual(['container', 'rm', '--force', 'net-dojo-dind']);
    expect(subArgvs).toContainEqual(['network', 'create', '--internal', 'net-dojo-dind-net']);
    expect(subArgvs.some((a) => a[0] === 'run')).toBe(true);
    expect(subArgvs.some((a) => a[0] === 'start')).toBe(false);
  });

  it('handles Docker 29 missing network/volume error strings without treating image not found as drift', async () => {
    let created = false;
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (!created) {
          return { exitCode: 1, stderr: 'Error response from daemon: container net-dojo-dind not found' };
        }
        return {
          stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
        };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error response from daemon: network net-dojo-dind-net not found' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error response from daemon: get net-dojo-dind-cache: no such volume' };
      }
      if (sub[0] === 'run') {
        created = true;
        return { stdout: 'cid-29\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });

    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    const subArgvs = calls.map((c) => c.args.slice(2));
    expect(subArgvs).toContainEqual(['network', 'create', '--internal', 'net-dojo-dind-net']);
    expect(subArgvs).toContainEqual(['volume', 'create', 'net-dojo-dind-cache']);
    expect(subArgvs.some((a) => a[0] === 'run')).toBe(true);

    // removeVolume treats both Docker error formats as already absent
    calls = [];
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error: No such volume: net-dojo-dind-cache' };
      }
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error response from daemon: No such container: net-dojo-dind' };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { exitCode: 1, stderr: 'Error response from daemon: network net-dojo-dind-net not found' };
      }
      return { stdout: '' };
    });
    await deleteDind(DEFAULT_DIND_NAMES);
    expect(calls.some((c) => c.args.includes('rm'))).toBe(false);

    // "image not found" must NOT trigger recreation of a running dind container
    calls = [];
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        if (sub[2] === '--format') {
          return {
            stdout: `/net-dojo-dind\ttrue\t${sampleImages.dind!.ref}@${sampleImages.dind!.digest}\t2026-12-17T00:00:00Z\n`,
          };
        }
        return { exitCode: 1, stderr: 'Error response from daemon: image foo:bar not found' };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-net\ttrue\n' };
      }
      if (sub[0] === 'exec' && sub[2] === 'docker' && sub[3] === 'image' && sub[4] === 'inspect') {
        return { stdout: `${sampleImages.busybox!.digest}\n` };
      }
      return { stdout: '' };
    });
    await ensureDind(DEFAULT_DIND_NAMES, { images: sampleImages, ttydContext });
    expect(calls.some((c) => c.args.slice(2)[0] === 'run')).toBe(false);
    expect(calls.some((c) => c.args.slice(2)[1] === 'rm')).toBe(false);
  });

  it('deleteDind removes container, network and volume by exact name without prune', async () => {
    installFakeDocker((args) => {
      const sub = args.slice(2);
      if (sub[0] === 'container' && sub[1] === 'inspect') {
        return { stdout: '/net-dojo-dind true\n' };
      }
      if (sub[0] === 'network' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-net\n' };
      }
      if (sub[0] === 'volume' && sub[1] === 'inspect') {
        return { stdout: 'net-dojo-dind-cache\n' };
      }
      return { stdout: '' };
    });

    await deleteDind(DEFAULT_DIND_NAMES);

    const subArgvs = calls.map((c) => c.args.slice(2));
    for (const argv of subArgvs) {
      expect(argv).not.toContain('prune');
    }
    expect(subArgvs).toContainEqual(['container', 'rm', '--force', 'net-dojo-dind']);
    expect(subArgvs).toContainEqual(['network', 'rm', 'net-dojo-dind-net']);
    expect(subArgvs).toContainEqual(['volume', 'rm', 'net-dojo-dind-cache']);
  });
});
