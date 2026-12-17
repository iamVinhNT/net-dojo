import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ForeignNameError,
  ProcessError,
  resetDockerRunner,
  setDockerRunner,
  type DockerRunner,
} from '../src/docker/index.js';
import {
  ManifestChecksumMismatchError,
  buildWorkstationImage,
  buildWorkstationRunArgs,
  deleteWorkstation,
  ensureWorkstation,
  readWorkstationImageTag,
  workstationImageTagPath,
  workstationState,
} from '../src/env/workstation.js';
import crypto from 'node:crypto';

interface RecordedCall {
  cmd: string;
  args: string[];
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeWorkstationDir(dir: string): void {
  fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM scratch\n');
  fs.writeFileSync(path.join(dir, 'entrypoint.sh'), '#!/bin/bash\nexec "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.bashrc'), '# bashrc\n');
  fs.writeFileSync(path.join(dir, '.vimrc'), 'set expandtab\n');
  fs.writeFileSync(path.join(dir, '.tmux.conf'), 'set -g mouse on\n');
}

describe('env/workstation', () => {
  const tempDirs: string[] = [];
  let calls: RecordedCall[];
  const originalDataDir = process.env.NET_DOJO_DATA_DIR;

  beforeEach(() => {
    calls = [];
  });

  afterEach(() => {
    resetDockerRunner();
    if (originalDataDir === undefined) {
      delete process.env.NET_DOJO_DATA_DIR;
    } else {
      process.env.NET_DOJO_DATA_DIR = originalDataDir;
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('produces exact docker run argv with non-root user, read-only rootfs, and single RO kubeconfig mount', () => {
    const dir = makeTempDir('ws-kube-');
    tempDirs.push(dir);
    const kubeconfig = path.join(dir, 'kubeconfig');
    fs.writeFileSync(kubeconfig, 'apiVersion: v1\nkind: Config\n', { mode: 0o600 });
    const realKubeconfig = fs.realpathSync(kubeconfig);

    const args = buildWorkstationRunArgs({
      container: 'net-dojo-workstation',
      network: 'net-dojo-kind',
      kubeconfigPath: kubeconfig,
      imageTag: 'net-dojo-workstation:0123456789abcdef',
    });

    expect(args).toEqual([
      'run',
      '-d',
      '--name',
      'net-dojo-workstation',
      '--network',
      'net-dojo-kind',
      '--init',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--read-only',
      '--pids-limit=512',
      '--memory=1g',
      '--memory-swap=1g',
      '--cpus=2',
      '--user=1000:1000',
      '-e',
      'HOME=/home/dojo',
      '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=64m',
      '--tmpfs=/home/dojo:rw,nosuid,nodev,exec,size=256m,uid=1000,gid=1000,mode=0750',
      '--mount',
      `type=bind,source=${realKubeconfig},destination=/etc/net-dojo/kubeconfig,readonly`,
      '--label',
      'net-dojo.managed=true',
      '--pull',
      'never',
      'net-dojo-workstation:0123456789abcdef',
    ]);
    expect(args).not.toContain('--privileged');
    expect(args.join(' ')).not.toContain('docker.sock');
  });

  it('refuses foreign container and network names', async () => {
    const dir = makeTempDir('ws-foreign-');
    tempDirs.push(dir);
    const kubeconfig = path.join(dir, 'kubeconfig');
    fs.writeFileSync(kubeconfig, 'k');

    expect(() =>
      buildWorkstationRunArgs({
        container: 'kube-dojo-workstation',
        network: 'net-dojo-kind',
        kubeconfigPath: kubeconfig,
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).toThrow(ForeignNameError);

    expect(() =>
      buildWorkstationRunArgs({
        container: 'net-dojo-workstation',
        network: 'kind',
        kubeconfigPath: kubeconfig,
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).toThrow(ForeignNameError);

    expect(() =>
      buildWorkstationRunArgs({
        container: 'net-dojo-workstation',
        network: 'net-dojo-net',
        kubeconfigPath: kubeconfig,
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).toThrow(/network/i);

    await expect(workstationState('kube-dojo-workstation')).rejects.toThrow(ForeignNameError);
    await expect(deleteWorkstation('kube-dojo-workstation')).rejects.toThrow(ForeignNameError);
    await expect(
      ensureWorkstation({
        container: 'foreign-ws',
        network: 'net-dojo-kind',
        kubeconfigPath: kubeconfig,
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).rejects.toThrow(ForeignNameError);
    await expect(
      ensureWorkstation({
        container: 'net-dojo-workstation',
        network: 'kind',
        kubeconfigPath: kubeconfig,
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).rejects.toThrow(ForeignNameError);
    await expect(
      ensureWorkstation({
        container: 'net-dojo-workstation',
        network: 'net-dojo-net',
        kubeconfigPath: kubeconfig,
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).rejects.toThrow(/network/i);
  });

  it('rejects missing, symlinked, or malformed kubeconfig paths', () => {
    const dir = makeTempDir('ws-kc-');
    tempDirs.push(dir);
    const realFile = path.join(dir, 'real-kubeconfig');
    fs.writeFileSync(realFile, 'k');
    const symlinkFile = path.join(dir, 'link-kubeconfig');
    fs.symlinkSync(realFile, symlinkFile);

    expect(() =>
      buildWorkstationRunArgs({
        container: 'net-dojo-workstation',
        network: 'net-dojo-kind',
        kubeconfigPath: path.join(dir, 'missing'),
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).toThrow(/does not exist/);

    expect(() =>
      buildWorkstationRunArgs({
        container: 'net-dojo-workstation',
        network: 'net-dojo-kind',
        kubeconfigPath: symlinkFile,
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).toThrow(/symbolic link/);

    expect(() =>
      buildWorkstationRunArgs({
        container: 'net-dojo-workstation',
        network: 'net-dojo-kind',
        kubeconfigPath: path.join(dir, 'bad,name'),
        imageTag: 'net-dojo-workstation:0123456789abcdef',
      }),
    ).toThrow(/invalid characters/);
  });

  it('keeps the same tag for identical content and changes when content changes', async () => {
    const wsDir = makeTempDir('ws-src-');
    const data = makeTempDir('ws-data-');
    const bin = makeTempDir('ws-bin-');
    tempDirs.push(wsDir, data, bin);

    makeFakeWorkstationDir(wsDir);
    const fakeKubectl = path.join(bin, 'kubectl-v1.37.0');
    const fakeTtyd = path.join(bin, 'ttyd-v1.7.7');
    const fakeManifest = path.join(bin, 'envoy-gateway-install.yaml');
    const manifestBytes = Buffer.from('apiVersion: v1\nkind: Namespace\nmetadata:\n  name: envoy-gateway-system\n');
    const manifestSha = crypto.createHash('sha256').update(manifestBytes).digest('hex');
    fs.writeFileSync(fakeKubectl, '#!/bin/sh\necho kubectl\n', { mode: 0o755 });
    fs.writeFileSync(fakeTtyd, '#!/bin/sh\necho ttyd\n', { mode: 0o755 });
    fs.writeFileSync(fakeManifest, manifestBytes, { mode: 0o644 });

    const resolver = (tool: string) => (tool === 'kubectl' ? fakeKubectl : fakeTtyd);
    const manifestLock = { url: 'https://example.com/install.yaml', sha256: manifestSha };

    const builtTags: string[] = [];
    const stagedDirs: string[] = [];
    const runner: DockerRunner = async (cmd, args) => {
      calls.push({ cmd, args });
      if (args.includes('image') && args.includes('inspect')) {
        if (builtTags.includes(args[args.length - 1]!)) {
          return { exitCode: 0, stdout: 'sha256:abc\n', stderr: '' };
        }
        throw new ProcessError('not found', 1, '', 'No such image');
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    setDockerRunner(runner);

    const first = await buildWorkstationImage({
      workstationDir: wsDir,
      dataDir: data,
      installMissingTools: false,
      toolResolver: resolver,
      manifestResolver: () => fakeManifest,
      manifestLock,
      buildImage: async (ctx, tag) => {
        stagedDirs.push(ctx);
        builtTags.push(tag);
      },
    });
    expect(first.built).toBe(true);
    expect(stagedDirs[0]?.startsWith(data)).toBe(true);
    expect(first.tag).toMatch(/^net-dojo-workstation:[0-9a-f]{16}$/);
    expect(fs.readFileSync(workstationImageTagPath(data), 'utf8').trim()).toBe(first.tag);
    expect(readWorkstationImageTag(data)).toBe(first.tag);

    // Second build with identical content keeps the same tag and skips rebuild
    const second = await buildWorkstationImage({
      workstationDir: wsDir,
      dataDir: data,
      installMissingTools: false,
      toolResolver: resolver,
      manifestResolver: () => fakeManifest,
      manifestLock,
      buildImage: async () => {
        throw new Error('should not rebuild');
      },
    });
    expect(second.built).toBe(false);
    expect(second.tag).toBe(first.tag);

    // Modifying a file produces a different tag
    fs.appendFileSync(path.join(wsDir, '.bashrc'), '# changed\n');
    const third = await buildWorkstationImage({
      workstationDir: wsDir,
      dataDir: data,
      installMissingTools: false,
      toolResolver: resolver,
      manifestResolver: () => fakeManifest,
      manifestLock,
      buildImage: async (_ctx, tag) => {
        builtTags.push(tag);
      },
    });
    expect(third.built).toBe(true);
    expect(third.tag).not.toBe(first.tag);

    // Modifying the manifest + lock produces a different tag
    const newManifestBytes = Buffer.from('apiVersion: v1\nkind: Namespace\nmetadata:\n  name: envoy-gateway-system\n  labels:\n    v: "2"\n');
    const newManifestSha = crypto.createHash('sha256').update(newManifestBytes).digest('hex');
    fs.writeFileSync(fakeManifest, newManifestBytes, { mode: 0o644 });
    const fourth = await buildWorkstationImage({
      workstationDir: wsDir,
      dataDir: data,
      installMissingTools: false,
      toolResolver: resolver,
      manifestResolver: () => fakeManifest,
      manifestLock: { url: 'https://example.com/install.yaml', sha256: newManifestSha },
      buildImage: async (_ctx, tag) => {
        builtTags.push(tag);
      },
    });
    expect(fourth.built).toBe(true);
    expect(fourth.tag).not.toBe(third.tag);
  });

  it('fails before docker build and writes nothing when manifest sha256 mismatches', async () => {
    const wsDir = makeTempDir('ws-bad-manifest-');
    const data = makeTempDir('ws-bad-data-');
    const bin = makeTempDir('ws-bad-bin-');
    tempDirs.push(wsDir, data, bin);

    makeFakeWorkstationDir(wsDir);
    const fakeKubectl = path.join(bin, 'kubectl-v1.37.0');
    const fakeTtyd = path.join(bin, 'ttyd-v1.7.7');
    fs.writeFileSync(fakeKubectl, '#!/bin/sh\necho kubectl\n', { mode: 0o755 });
    fs.writeFileSync(fakeTtyd, '#!/bin/sh\necho ttyd\n', { mode: 0o755 });

    const resolver = (tool: string) => (tool === 'kubectl' ? fakeKubectl : fakeTtyd);
    let buildCalled = false;

    const fakeFetch: typeof fetch = async () =>
      new Response('tampered-manifest-bytes', { status: 200 });

    await expect(
      buildWorkstationImage({
        workstationDir: wsDir,
        dataDir: data,
        installMissingTools: false,
        toolResolver: resolver,
        manifestLock: {
          url: 'https://example.com/install.yaml',
          sha256: 'a'.repeat(64),
        },
        fetch: fakeFetch,
        buildImage: async () => {
          buildCalled = true;
        },
      }),
    ).rejects.toThrow(ManifestChecksumMismatchError);

    expect(buildCalled).toBe(false);
    expect(fs.existsSync(path.join(data, 'manifests', 'envoy-gateway-install.yaml'))).toBe(false);
    expect(fs.existsSync(workstationImageTagPath(data))).toBe(false);
  });

  it('ensureWorkstation is idempotent when matching and recreates on stopped or config mismatch', async () => {
    const data = makeTempDir('ws-ensure-');
    tempDirs.push(data);
    process.env.NET_DOJO_DATA_DIR = data;
    const kubeconfig = path.join(data, 'kubeconfig');
    fs.writeFileSync(kubeconfig, 'apiVersion: v1\n', { mode: 0o600 });
    const realKubeconfig = fs.realpathSync(kubeconfig);
    const expectedTag = 'net-dojo-workstation:0123456789abcdef';
    fs.writeFileSync(workstationImageTagPath(data), `${expectedTag}\n`);

    let state: 'absent' | 'running' | 'stopped' = 'absent';
    let currentImage = expectedTag;
    let currentNetwork = 'net-dojo-kind';
    let currentMount = `bind:${realKubeconfig}:/etc/net-dojo/kubeconfig:false;`;

    setDockerRunner(async (cmd, args) => {
      calls.push({ cmd, args });
      if (args[2] === 'container' && args[3] === 'inspect') {
        if (state === 'absent') {
          throw new ProcessError('no such', 1, '', 'Error: No such container: net-dojo-workstation');
        }
        const fmt = args[5] ?? '';
        if (fmt.includes('.Config.Image')) {
          return {
            exitCode: 0,
            stdout: `/net-dojo-workstation\t${state === 'running' ? 'true' : 'false'}\t${currentImage}\t${currentNetwork}\t${currentMount}\n`,
            stderr: '',
          };
        }
        return {
          exitCode: 0,
          stdout: `/net-dojo-workstation ${state === 'running' ? 'true' : 'false'}\n`,
          stderr: '',
        };
      }
      if (args[2] === 'container' && args[3] === 'rm') {
        state = 'absent';
        return { exitCode: 0, stdout: 'net-dojo-workstation\n', stderr: '' };
      }
      if (args[2] === 'run') {
        state = 'running';
        currentImage = expectedTag;
        currentNetwork = 'net-dojo-kind';
        currentMount = `bind:${realKubeconfig}:/etc/net-dojo/kubeconfig:false;`;
        return { exitCode: 0, stdout: 'cid\n', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    // Absent -> runs container
    await ensureWorkstation();
    expect(calls.some((c) => c.args.includes('run'))).toBe(true);
    expect(await workstationState()).toBe('running');

    // Already running with matching image, network, and mount -> no-op
    calls = [];
    await ensureWorkstation();
    expect(calls.some((c) => c.args.includes('run'))).toBe(false);

    // Running on another network -> removes and recreates
    currentNetwork = 'net-dojo-test-other';
    calls = [];
    await ensureWorkstation();
    expect(calls.some((c) => c.args.includes('rm'))).toBe(true);
    expect(calls.some((c) => c.args.includes('run'))).toBe(true);

    // Running with older image -> removes and recreates
    currentImage = 'net-dojo-workstation:fedcba9876543210';
    calls = [];
    await ensureWorkstation();
    expect(calls.some((c) => c.args.includes('rm'))).toBe(true);
    expect(calls.some((c) => c.args.includes('run'))).toBe(true);

    // Running with wrong mount -> removes and recreates
    currentMount = 'bind:/tmp/other:/etc/net-dojo/kubeconfig:false;';
    calls = [];
    await ensureWorkstation();
    expect(calls.some((c) => c.args.includes('rm'))).toBe(true);
    expect(calls.some((c) => c.args.includes('run'))).toBe(true);

    // Stopped -> removes and recreates
    state = 'stopped';
    calls = [];
    await ensureWorkstation();
    expect(calls.some((c) => c.args.includes('rm'))).toBe(true);
    expect(calls.some((c) => c.args.includes('run'))).toBe(true);

    // Delete -> removes
    await deleteWorkstation();
    expect(await workstationState()).toBe('absent');
  });
});
