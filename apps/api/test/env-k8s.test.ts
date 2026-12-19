import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { ERROR_CODES } from '@net-dojo/shared';
import {
  ForeignNameError,
  ProcessError,
  resetDockerRunner,
  setDockerRunner,
  type DockerRunner,
} from '../src/docker/index.js';
import type { JobContext } from '../src/jobs/index.js';
import type { RunOptions, StreamHandle, StreamOptions } from '../src/tools/index.js';
import {
  K8S_JOB_CREATE,
  K8S_JOB_DELETE,
  ImagePreloadError,
  buildKindConfigYaml,
  clusterState,
  createCluster,
  deleteCluster,
  ensureKindNetwork,
  importImages,
  resetKindRunner,
  setKindRunner,
} from '../src/env/k8s.js';

interface RecordedDockerCall {
  cmd: string;
  args: string[];
  options?: RunOptions;
}

interface RecordedKindCall {
  kindBin: string;
  args: string[];
  env?: Record<string, string>;
}

function makeFakeJobContext(): {
  ctx: JobContext;
  statuses: string[];
  lines: string[];
} {
  const statuses: string[] = [];
  const lines: string[] = [];
  const ac = new AbortController();
  const ctx: JobContext = {
    jobId: '00000000-0000-4000-8000-000000000001',
    signal: ac.signal,
    emit: () => {},
    emitStatus: (s) => statuses.push(s),
    emitLine: (l) => lines.push(l),
  };
  return { ctx, statuses, lines };
}

function makeStreamHandle(promise: Promise<number>): StreamHandle {
  return Object.assign(promise, {
    child: null as unknown as ChildProcess,
    promise,
  });
}

describe('env/k8s', () => {
  const origDataDir = process.env.NET_DOJO_DATA_DIR;
  const origDockerContext = process.env.DOCKER_CONTEXT;
  const origDockerHost = process.env.DOCKER_HOST;

  let tmpDir: string;
  let dockerCalls: RecordedDockerCall[];
  let kindCalls: RecordedKindCall[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-k8s-unit-'));
    process.env.NET_DOJO_DATA_DIR = tmpDir;
    dockerCalls = [];
    kindCalls = [];
  });

  afterEach(() => {
    resetDockerRunner();
    resetKindRunner();
    if (origDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = origDataDir;
    if (origDockerContext === undefined) delete process.env.DOCKER_CONTEXT;
    else process.env.DOCKER_CONTEXT = origDockerContext;
    if (origDockerHost === undefined) delete process.env.DOCKER_HOST;
    else process.env.DOCKER_HOST = origDockerHost;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function installFakeDocker(
    handler?: (args: string[], options?: RunOptions) => { stdout?: string; stderr?: string; exitCode?: number },
  ): void {
    const runner: DockerRunner = async (cmd, args, options) => {
      dockerCalls.push({ cmd, args, options });
      // Default context endpoint
      if (args[2] === 'context' && args[3] === 'inspect' && args[4] === 'default') {
        return { stdout: 'unix:///var/run/docker.sock\n', stderr: '', exitCode: 0 };
      }
      const res = handler?.(args, options);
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

  function installFakeKind(
    handler?: (args: string[], options?: RunOptions | StreamOptions) => { stdout?: string; stderr?: string; exitCode?: number },
  ): void {
    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    setKindRunner({
      installTool: async () => ({
        tool: 'kind',
        version: 'v0.33.0',
        path: fakeBin,
        downloaded: false,
      }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        const res = handler?.(args, options);
        const exitCode = res?.exitCode ?? 0;
        if (exitCode !== 0) {
          throw new ProcessError(
            `kind exited with code ${exitCode}`,
            exitCode,
            res?.stdout ?? '',
            res?.stderr ?? '',
          );
        }
        return { stdout: res?.stdout ?? '', stderr: res?.stderr ?? '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        options?.onStdout?.('Creating cluster...');
        const res = handler?.(args, options);
        const exitCode = res?.exitCode ?? 0;
        if (exitCode !== 0) {
          return makeStreamHandle(
            Promise.reject(new ProcessError(`kind exited with code ${exitCode}`, exitCode, '', res?.stderr ?? '')),
          );
        }
        return makeStreamHandle(Promise.resolve(0));
      },
    });
  }

  it('exports job kind constants matching jobs/manager.ts', () => {
    expect(K8S_JOB_CREATE).toBe('k8s:create');
    expect(K8S_JOB_DELETE).toBe('k8s:delete');
  });

  it('buildKindConfigYaml produces 1 control-plane, 2 workers, and nftables kube-proxy', () => {
    const yaml = buildKindConfigYaml();
    expect(yaml).toContain('kubeProxyMode: nftables');
    expect(yaml.match(/role: control-plane/g)?.length).toBe(1);
    expect(yaml.match(/role: worker/g)?.length).toBe(2);
  });

  it('refuses foreign cluster and network names before any docker or kind call', async () => {
    installFakeDocker();
    installFakeKind();
    const { ctx } = makeFakeJobContext();

    for (const badCluster of ['kube-dojo-1-37', 'default', 'net-dojo-other', 'kind']) {
      await expect(createCluster(ctx, { clusterName: badCluster })).rejects.toBeInstanceOf(ForeignNameError);
      await expect(clusterState({ clusterName: badCluster })).rejects.toBeInstanceOf(ForeignNameError);
      await expect(deleteCluster(ctx, { clusterName: badCluster })).rejects.toBeInstanceOf(ForeignNameError);
    }

    for (const badNet of ['kind', 'bridge', 'kube-dojo-net', 'net-dojo-other', 'net-dojo-net', 'net-dojo-sandbox']) {
      await expect(ensureKindNetwork(badNet)).rejects.toBeInstanceOf(ForeignNameError);
      await expect(createCluster(ctx, { networkName: badNet })).rejects.toBeInstanceOf(ForeignNameError);
      await expect(deleteCluster(ctx, { networkName: badNet })).rejects.toBeInstanceOf(ForeignNameError);
    }

    for (const badKubeconfig of [
      '',
      'kubeconfig',
      '.data/kubeconfig',
      'relative/kubeconfig',
      '/tmp/outside-data-dir-kubeconfig',
      tmpDir,
    ]) {
      await expect(createCluster(ctx, { kubeconfigPath: badKubeconfig })).rejects.toThrow(/kubeconfig/i);
      await expect(deleteCluster(ctx, { kubeconfigPath: badKubeconfig })).rejects.toThrow(/kubeconfig/i);
    }

    expect(dockerCalls).toHaveLength(0);
    expect(kindCalls).toHaveLength(0);
  });

  it('ensureKindNetwork creates a plain bridge (not --internal) when absent', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { exitCode: 1, stderr: 'Error: No such network: net-dojo-kind' };
      }
      return { stdout: 'abc\n' };
    });

    await ensureKindNetwork('net-dojo-kind');
    const createCall = dockerCalls.find((c) => c.args[2] === 'network' && c.args[3] === 'create');
    expect(createCall).toBeDefined();
    expect(createCall!.args).toEqual(['--context', 'default', 'network', 'create', '--driver', 'bridge', 'net-dojo-kind']);
    expect(createCall!.args).not.toContain('--internal');

    // Docker 29 format: "network <name> not found"
    dockerCalls = [];
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { exitCode: 1, stderr: 'Error response from daemon: network net-dojo-kind not found' };
      }
      return { stdout: 'abc\n' };
    });

    await ensureKindNetwork('net-dojo-kind');
    const createCall29 = dockerCalls.find((c) => c.args[2] === 'network' && c.args[3] === 'create');
    expect(createCall29).toBeDefined();
    expect(createCall29!.args).toEqual(['--context', 'default', 'network', 'create', '--driver', 'bridge', 'net-dojo-kind']);
    expect(createCall29!.args).not.toContain('--internal');
  });

  it('createCluster passes --kubeconfig, KIND_EXPERIMENTAL_DOCKER_NETWORK, and default DOCKER_HOST even with foreign DOCKER_CONTEXT', async () => {
    process.env.DOCKER_CONTEXT = 'remote-evil-context';
    process.env.DOCKER_HOST = 'tcp://192.0.2.99:2375';

    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      if (args[2] === 'image' && args[3] === 'inspect') {
        return {
          stdout: JSON.stringify([
            'docker.io/library/busybox@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec',
          ]),
        };
      }
      if (args[2] === 'exec' && args[4] === 'crictl') {
        return { stdout: 'IMAGE                           TAG     IMAGE ID\ndocker.io/library/busybox       1.37    abc\n' };
      }
      return { stdout: '' };
    });

    let clusterCreated = false;
    installFakeKind((args) => {
      if (args[0] === 'create' && args[1] === 'cluster') {
        clusterCreated = true;
        return { stdout: '' };
      }
      if (args[0] === 'get' && args[1] === 'kubeconfig') {
        return { stdout: 'apiVersion: v1\nkind: Config\nclusters: []\n' };
      }
      if (args[0] === 'get' && args[1] === 'nodes') {
        return { stdout: clusterCreated ? 'net-dojo-k8s-control-plane\nnet-dojo-k8s-worker\nnet-dojo-k8s-worker2\n' : '' };
      }
      return { stdout: '' };
    });

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    const { ctx, statuses, lines } = makeFakeJobContext();

    await createCluster(ctx, {
      kubeconfigPath,
      images: [
        {
          name: 'busybox',
          ref: 'docker.io/library/busybox:1.37',
          digest: 'sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec',
          use: ['kind'],
        },
      ],
    });

    const createCall = kindCalls.find((c) => c.args[0] === 'create' && c.args[1] === 'cluster');
    expect(createCall).toBeDefined();
    expect(createCall!.args).toContain('--kubeconfig');
    expect(createCall!.args[createCall!.args.indexOf('--kubeconfig') + 1]).toBe(kubeconfigPath);
    expect(createCall!.args).toContain('--wait');
    expect(createCall!.args[createCall!.args.indexOf('--wait') + 1]).toBe('180s');
    expect(createCall!.env).toEqual({
      DOCKER_HOST: 'unix:///var/run/docker.sock',
      KIND_EXPERIMENTAL_DOCKER_NETWORK: 'net-dojo-kind',
    });
    expect(createCall!.env).not.toHaveProperty('KUBECONFIG');

    // Every kind call is either `get nodes|clusters|kubeconfig` (no --kubeconfig flag)
    // or carries --kubeconfig <non-empty absolute path>, and never sets KUBECONFIG in env.
    for (const call of kindCalls) {
      expect(call.env?.DOCKER_HOST).toBe('unix:///var/run/docker.sock');
      expect(call.env).not.toHaveProperty('KUBECONFIG');
      const isGetSubcommand =
        call.args[0] === 'get' && ['nodes', 'clusters', 'kubeconfig'].includes(call.args[1] ?? '');
      if (!isGetSubcommand) {
        const idx = call.args.indexOf('--kubeconfig');
        expect(idx).toBeGreaterThan(-1);
        const val = call.args[idx + 1] ?? '';
        expect(val.length).toBeGreaterThan(0);
        expect(path.isAbsolute(val)).toBe(true);
      }
    }

    // Internal kubeconfig written with mode 0600
    expect(fs.existsSync(kubeconfigPath)).toBe(true);
    expect(fs.statSync(kubeconfigPath).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(kubeconfigPath, 'utf8')).toContain('apiVersion: v1');

    expect(statuses.length).toBeGreaterThan(0);
    expect(lines).toContain('Creating cluster...');
  });

  it('importImages fails with IMAGE_PRELOAD_FAILED and includes ProcessError stderr', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'image' && args[3] === 'inspect') {
        return { exitCode: 1, stderr: 'No such image' };
      }
      if (args[2] === 'pull') {
        return { exitCode: 1, stderr: 'manifest unknown: broken:1.0 not found' };
      }
      return { stdout: '' };
    });

    installFakeKind((args) => {
      if (args[0] === 'get' && args[1] === 'nodes') {
        return { stdout: 'net-dojo-k8s-control-plane\n' };
      }
      return { stdout: '' };
    });

    const { ctx } = makeFakeJobContext();
    await expect(
      importImages(ctx, {
        images: [
          {
            name: 'broken-img',
            ref: 'docker.io/library/broken:1.0',
            digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
            use: ['kind'],
          },
        ],
      }),
    ).rejects.toMatchObject({
      name: 'ImagePreloadError',
      code: ERROR_CODES.IMAGE_PRELOAD_FAILED,
      message: expect.stringMatching(/docker\.io\/library\/broken:1\.0.*manifest unknown: broken:1\.0 not found/),
    });
  });

  it('importImages checks crictl images on every node with exact repo and tag on the same line', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'image' && args[3] === 'inspect') {
        return {
          stdout: JSON.stringify([
            'docker.io/library/busybox@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec',
          ]),
        };
      }
      if (args[2] === 'exec' && args[4] === 'crictl') {
        const node = args[3];
        if (node === 'net-dojo-k8s-worker') {
          // Unrelated repo and unrelated tag on different lines must NOT match
          return {
            stdout: [
              'IMAGE                        TAG     IMAGE ID',
              'docker.io/library/busybox    1.36    aaa',
              'docker.io/library/alpine     1.37    bbb',
            ].join('\n'),
          };
        }
        return { stdout: 'IMAGE                           TAG     IMAGE ID\ndocker.io/library/busybox       1.37    abc\n' };
      }
      return { stdout: '' };
    });

    installFakeKind((args) => {
      if (args[0] === 'get' && args[1] === 'nodes') {
        return { stdout: 'net-dojo-k8s-control-plane\nnet-dojo-k8s-worker\n' };
      }
      return { stdout: '' };
    });

    const { ctx } = makeFakeJobContext();
    await expect(
      importImages(ctx, {
        images: [
          {
            name: 'busybox',
            ref: 'docker.io/library/busybox:1.37',
            digest: 'sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec',
            use: ['kind'],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ImagePreloadError);
  });

  it('importImages pulls by ref@digest, saves by ref@digest, and tags inside nodes when host tag has another digest', async () => {
    const pinnedDigest = 'sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec';
    const pinnedRef = `docker.io/library/busybox:1.37@${pinnedDigest}`;
    installFakeDocker((args) => {
      if (args[2] === 'image' && args[3] === 'inspect') {
        const target = args[args.length - 1];
        if (target === 'docker.io/library/busybox:1.37') {
          return { stdout: JSON.stringify(['docker.io/library/busybox@sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff']) };
        }
        if (target === pinnedRef) {
          return { stdout: JSON.stringify([`docker.io/library/busybox@${pinnedDigest}`]) };
        }
      }
      if (args[2] === 'exec' && args[4] === 'ctr' && args[8] === 'import') {
        return { stdout: 'unpacking import-2026-12-17 (sha256:1234)...done\n' };
      }
      if (args[2] === 'exec' && args[4] === 'crictl') {
        return { stdout: 'IMAGE                           TAG     IMAGE ID\ndocker.io/library/busybox       1.37    abc\n' };
      }
      return { stdout: '' };
    });

    installFakeKind((args) => {
      if (args[0] === 'get' && args[1] === 'nodes') {
        return { stdout: 'net-dojo-k8s-control-plane\n' };
      }
      return { stdout: '' };
    });

    const { ctx } = makeFakeJobContext();
    await importImages(ctx, {
      images: [
        {
          name: 'busybox',
          ref: 'docker.io/library/busybox:1.37',
          digest: pinnedDigest,
          use: ['kind'],
        },
      ],
    });

    expect(dockerCalls.some((c) => c.args[2] === 'pull' && c.args[3] === pinnedRef)).toBe(true);
    expect(dockerCalls.some((c) => c.args[2] === 'save' && c.args.includes(pinnedRef))).toBe(true);
    expect(
      dockerCalls.some(
        (c) =>
          c.args[2] === 'exec' &&
          c.args[3] === 'net-dojo-k8s-control-plane' &&
          c.args[4] === 'ctr' &&
          c.args[8] === 'tag' &&
          c.args.includes('import-2026-12-17') &&
          c.args.includes('docker.io/library/busybox:1.37'),
      ),
    ).toBe(true);
  });

  it('createCluster rolls back cluster and kubeconfig when post-create step fails', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      if (args[2] === 'image' && args[3] === 'inspect') {
        return { exitCode: 1, stderr: 'No such image' };
      }
      if (args[2] === 'pull') {
        return { exitCode: 1, stderr: 'pull denied' };
      }
      return { stdout: '' };
    });

    const kindSignals: Array<AbortSignal | undefined> = [];
    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    let clusterCreated = false;
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        kindSignals.push(options?.signal);
        if (args[0] === 'get' && args[1] === 'kubeconfig') {
          return { stdout: 'apiVersion: v1\nkind: Config\n', stderr: '', exitCode: 0 };
        }
        if (args[0] === 'get' && args[1] === 'nodes') {
          return { stdout: clusterCreated ? 'net-dojo-k8s-control-plane\n' : '', stderr: '', exitCode: 0 };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        clusterCreated = true;
        return makeStreamHandle(Promise.resolve(0));
      },
    });

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    const { ctx } = makeFakeJobContext();

    await expect(
      createCluster(ctx, {
        kubeconfigPath,
        images: [
          {
            name: 'broken',
            ref: 'docker.io/library/broken:1.0',
            digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
            use: ['kind'],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ImagePreloadError);

    const delIdx = kindCalls.findIndex((c) => c.args[0] === 'delete' && c.args[1] === 'cluster');
    expect(delIdx).toBeGreaterThan(-1);
    expect(kindCalls[delIdx]!.args).toEqual([
      'delete',
      'cluster',
      '--name',
      'net-dojo-k8s',
      '--kubeconfig',
      kubeconfigPath,
    ]);
    // Rollback must not be tied to ctx.signal
    expect(kindSignals[delIdx]).toBeUndefined();
    expect(fs.existsSync(kubeconfigPath)).toBe(false);
  });

  it('createCluster refuses to delete an already-existing cluster even if kind was absent before install', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      return { stdout: '' };
    });

    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: true }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => true,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        if (args[0] === 'get' && args[1] === 'clusters') {
          return { stdout: 'net-dojo-k8s\n', stderr: '', exitCode: 0 };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        return makeStreamHandle(Promise.resolve(0));
      },
    });

    const { ctx } = makeFakeJobContext();
    await expect(
      createCluster(ctx, { kubeconfigPath: path.join(tmpDir, 'kubeconfig') }),
    ).rejects.toThrow(/already exists/);

    expect(kindCalls.some((c) => c.args[0] === 'create' && c.args[1] === 'cluster')).toBe(false);
    expect(kindCalls.some((c) => c.args[0] === 'delete' && c.args[1] === 'cluster')).toBe(false);
  });

  it('createCluster does NOT roll back when kind create fails because nodes already exist', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      return { stdout: '' };
    });

    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    let getNodesCount = 0;
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        if (args[0] === 'get' && args[1] === 'clusters') {
          return { stdout: '', stderr: '', exitCode: 0 };
        }
        if (args[0] === 'get' && args[1] === 'nodes') {
          getNodesCount += 1;
          // Before create: none. If checked after create: another process created the node.
          return getNodesCount === 1
            ? { stdout: '', stderr: '', exitCode: 0 }
            : { stdout: 'net-dojo-k8s-control-plane\n', stderr: '', exitCode: 0 };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        const msg = 'ERROR: failed to create cluster: node(s) already exist for a cluster with the name "net-dojo-k8s"';
        options?.onStderr?.(msg);
        return makeStreamHandle(Promise.reject(new ProcessError('kind exited with code 1', 1, '', msg)));
      },
    });

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    fs.writeFileSync(kubeconfigPath, 'existing-kubeconfig', { mode: 0o600 });
    const { ctx } = makeFakeJobContext();

    await expect(createCluster(ctx, { kubeconfigPath })).rejects.toMatchObject({
      stderr: expect.stringMatching(/already exist/i),
    });
    expect(kindCalls.some((c) => c.args[0] === 'delete' && c.args[1] === 'cluster')).toBe(false);
    expect(fs.existsSync(kubeconfigPath)).toBe(true);
  });

  it('createCluster rolls back when kind create fails after creating new nodes', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      return { stdout: '' };
    });

    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    let getNodesCount = 0;
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        if (args[0] === 'get' && args[1] === 'clusters') {
          return { stdout: '', stderr: '', exitCode: 0 };
        }
        if (args[0] === 'get' && args[1] === 'nodes') {
          getNodesCount += 1;
          return getNodesCount === 1
            ? { stdout: '', stderr: '', exitCode: 0 }
            : { stdout: 'net-dojo-k8s-control-plane\n', stderr: '', exitCode: 0 };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        return makeStreamHandle(
          Promise.reject(new ProcessError('kind exited with code 1', 1, '', 'waiting for control plane timed out')),
        );
      },
    });

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    const { ctx } = makeFakeJobContext();

    await expect(createCluster(ctx, { kubeconfigPath })).rejects.toThrow(/kind exited with code 1/);
    expect(kindCalls.some((c) => c.args[0] === 'delete' && c.args[1] === 'cluster')).toBe(true);
    expect(fs.existsSync(kubeconfigPath)).toBe(false);
  });

  it('createCluster does NOT run kind delete when kind create fails before any node was created', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      return { stdout: '' };
    });

    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        return makeStreamHandle(
          Promise.reject(new ProcessError('kind exited with code 1', 1, '', 'failed to pull node image')),
        );
      },
    });

    const { ctx } = makeFakeJobContext();
    await expect(createCluster(ctx, { kubeconfigPath: path.join(tmpDir, 'kubeconfig') })).rejects.toThrow(
      /kind exited with code 1/,
    );
    expect(kindCalls.some((c) => c.args[0] === 'delete' && c.args[1] === 'cluster')).toBe(false);
  });

  it('createCluster skips rollback and warns when getKindNodes fails during rollback', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      return { stdout: '' };
    });

    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    let getNodesCalls = 0;
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        if (args[0] === 'get' && args[1] === 'nodes') {
          getNodesCalls += 1;
          if (getNodesCalls === 1) {
            return { stdout: '', stderr: '', exitCode: 0 };
          }
          throw new ProcessError('docker unreachable', 1, '', 'Cannot connect to daemon');
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        return makeStreamHandle(
          Promise.reject(new ProcessError('kind exited with code 1', 1, '', 'control plane timeout')),
        );
      },
    });

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    fs.writeFileSync(kubeconfigPath, 'keep-me', { mode: 0o600 });
    const { ctx, lines } = makeFakeJobContext();

    await expect(createCluster(ctx, { kubeconfigPath })).rejects.toThrow(/kind exited with code 1/);
    expect(kindCalls.some((c) => c.args[0] === 'delete' && c.args[1] === 'cluster')).toBe(false);
    expect(fs.existsSync(kubeconfigPath)).toBe(true);
    expect(lines.some((l) => /could not verify kind nodes before rollback/i.test(l))).toBe(true);
  });

  it('createCluster skips rollback when post-create current nodes include an unowned node', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      if (args[2] === 'image' && args[3] === 'inspect') {
        return { exitCode: 1, stderr: 'No such image' };
      }
      if (args[2] === 'pull') {
        return { exitCode: 1, stderr: 'pull denied' };
      }
      return { stdout: '' };
    });

    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    let getNodesCalls = 0;
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        if (args[0] === 'get' && args[1] === 'kubeconfig') {
          return { stdout: 'apiVersion: v1\nkind: Config\n', stderr: '', exitCode: 0 };
        }
        if (args[0] === 'get' && args[1] === 'nodes') {
          getNodesCalls += 1;
          if (getNodesCalls === 1) return { stdout: '', stderr: '', exitCode: 0 };
          if (getNodesCalls === 2) return { stdout: 'net-dojo-k8s-control-plane\n', stderr: '', exitCode: 0 };
          // Simulate an unexpected foreign node appearing before rollback
          return {
            stdout: 'net-dojo-k8s-control-plane\nnet-dojo-k8s-worker99\n',
            stderr: '',
            exitCode: 0,
          };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        return makeStreamHandle(Promise.resolve(0));
      },
    });

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    const { ctx, lines } = makeFakeJobContext();

    await expect(
      createCluster(ctx, {
        kubeconfigPath,
        images: [
          {
            name: 'broken',
            ref: 'docker.io/library/broken:1.0',
            digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
            use: ['kind'],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ImagePreloadError);

    expect(kindCalls.some((c) => c.args[0] === 'delete' && c.args[1] === 'cluster')).toBe(false);
    expect(lines.some((l) => /do not all belong to this job/i.test(l))).toBe(true);
  });

  it('createCluster emits a warning line when rollback kind delete fails and logs 0-node case', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      if (args[2] === 'image' && args[3] === 'inspect') {
        return { exitCode: 1, stderr: 'No such image' };
      }
      if (args[2] === 'pull') {
        return { exitCode: 1, stderr: 'pull denied' };
      }
      return { stdout: '' };
    });

    const fakeBin = path.join(tmpDir, 'bin', 'kind-v0.33.0');
    const ac = new AbortController();
    let getNodesCalls = 0;
    let recordSignal: AbortSignal | undefined = ac.signal;
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        if (args[0] === 'get' && args[1] === 'nodes') {
          getNodesCalls += 1;
          if (getNodesCalls === 1) return { stdout: '', stderr: '', exitCode: 0 };
          if (getNodesCalls === 2) {
            recordSignal = options?.signal;
            return { stdout: 'net-dojo-k8s-control-plane\n', stderr: '', exitCode: 0 };
          }
          return { stdout: 'net-dojo-k8s-control-plane\n', stderr: '', exitCode: 0 };
        }
        if (args[0] === 'get' && args[1] === 'kubeconfig') {
          return { stdout: 'apiVersion: v1\nkind: Config\n', stderr: '', exitCode: 0 };
        }
        if (args[0] === 'delete' && args[1] === 'cluster') {
          throw new ProcessError('delete failed', 1, '', 'daemon busy');
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
      runStream: (bin, args, options) => {
        kindCalls.push({ kindBin: bin, args, env: options?.env });
        return makeStreamHandle(Promise.resolve(0));
      },
    });

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    const { ctx, lines } = makeFakeJobContext();
    await expect(
      createCluster(ctx, {
        kubeconfigPath,
        images: [
          {
            name: 'broken',
            ref: 'docker.io/library/broken:1.0',
            digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
            use: ['kind'],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ImagePreloadError);

    expect(recordSignal).toBeUndefined();
    expect(lines.some((l) => /rollback delete failed/i.test(l))).toBe(true);
    expect(fs.existsSync(kubeconfigPath)).toBe(false);

    // 0-node case emits explicit message
    const ctx2 = makeFakeJobContext();
    setKindRunner({
      installTool: async () => ({ tool: 'kind', version: 'v0.33.0', path: fakeBin, downloaded: false }),
      toolPath: () => fakeBin,
      toolBinaryAbsent: () => false,
      run: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
      runStream: () =>
        makeStreamHandle(Promise.reject(new ProcessError('kind exited with code 1', 1, '', 'early failure'))),
    });
    await expect(createCluster(ctx2.ctx, { kubeconfigPath })).rejects.toThrow(/kind exited with code 1/);
    expect(ctx2.lines.some((l) => /No kind nodes were created/i.test(l))).toBe(true);
  });

  it('importImages throws ImagePreloadError when crictl images does not list the imported image', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'image' && args[3] === 'inspect') {
        return {
          stdout: JSON.stringify([
            'docker.io/library/busybox@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec',
          ]),
        };
      }
      if (args[2] === 'exec' && args[4] === 'crictl') {
        return { stdout: 'IMAGE TAG IMAGE ID\n' };
      }
      return { stdout: '' };
    });

    installFakeKind((args) => {
      if (args[0] === 'get' && args[1] === 'nodes') {
        return { stdout: 'net-dojo-k8s-control-plane\n' };
      }
      return { stdout: '' };
    });

    const { ctx } = makeFakeJobContext();
    await expect(
      importImages(ctx, {
        images: [
          {
            name: 'busybox',
            ref: 'docker.io/library/busybox:1.37',
            digest: 'sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec',
            use: ['kind'],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ImagePreloadError);
  });

  it('clusterState returns absent, running, and error appropriately', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'container' && args[3] === 'inspect') {
        return { stdout: 'true\t2026-12-17T00:00:00Z\tdocker.io/kindest/node:v1.37.0\n' };
      }
      return { stdout: '' };
    });

    // 1. Absent when not in kind get clusters
    installFakeKind((args) => {
      if (args[0] === 'get' && args[1] === 'clusters') {
        return { stdout: 'kube-dojo-1-37\n' };
      }
      return { stdout: '' };
    });
    expect(await clusterState()).toEqual({ state: 'absent', imageTag: null, startedAt: null });

    // 2. Running when all nodes are running
    installFakeKind((args) => {
      if (args[0] === 'get' && args[1] === 'clusters') {
        return { stdout: 'net-dojo-k8s\n' };
      }
      if (args[0] === 'get' && args[1] === 'nodes') {
        return { stdout: 'net-dojo-k8s-control-plane\nnet-dojo-k8s-worker\n' };
      }
      return { stdout: '' };
    });
    expect(await clusterState()).toEqual({
      state: 'running',
      imageTag: 'docker.io/kindest/node:v1.37.0',
      startedAt: '2026-12-17T00:00:00Z',
    });

    // 3. Error when a node is stopped
    installFakeDocker((args) => {
      if (args[2] === 'container' && args[3] === 'inspect') {
        const node = args[args.length - 1];
        if (node === 'net-dojo-k8s-worker') {
          return { stdout: 'false\t2026-12-17T00:00:00Z\tdocker.io/kindest/node:v1.37.0\n' };
        }
        return { stdout: 'true\t2026-12-17T00:00:00Z\tdocker.io/kindest/node:v1.37.0\n' };
      }
      return { stdout: '' };
    });
    const errState = await clusterState();
    expect(errState.state).toBe('error');
    expect(errState.error).toContain('net-dojo-k8s-worker');
  });

  it('deleteCluster passes --kubeconfig and DOCKER_HOST, deletes kubeconfig, and removes network by exact name', async () => {
    installFakeDocker((args) => {
      if (args[2] === 'network' && args[3] === 'inspect') {
        return { stdout: 'net-dojo-kind\n' };
      }
      return { stdout: '' };
    });
    installFakeKind();

    const kubeconfigPath = path.join(tmpDir, 'kubeconfig');
    fs.writeFileSync(kubeconfigPath, 'dummy', { mode: 0o600 });

    const { ctx } = makeFakeJobContext();
    await deleteCluster(ctx, { kubeconfigPath });

    const delCall = kindCalls.find((c) => c.args[0] === 'delete' && c.args[1] === 'cluster');
    expect(delCall).toBeDefined();
    expect(delCall!.args).toEqual([
      'delete',
      'cluster',
      '--name',
      'net-dojo-k8s',
      '--kubeconfig',
      kubeconfigPath,
    ]);
    expect(delCall!.env).toEqual({ DOCKER_HOST: 'unix:///var/run/docker.sock' });

    expect(fs.existsSync(kubeconfigPath)).toBe(false);

    const netRmCall = dockerCalls.find((c) => c.args[2] === 'network' && c.args[3] === 'rm');
    expect(netRmCall).toBeDefined();
    expect(netRmCall!.args).toEqual(['--context', 'default', 'network', 'rm', 'net-dojo-kind']);
  });
});
