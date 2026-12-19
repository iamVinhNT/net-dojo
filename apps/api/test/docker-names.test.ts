import { describe, it, expect, afterEach } from 'vitest';
import {
  isOwnedName,
  isOwnedClusterName,
  assertOwnedClusterName,
  isDockerNotFound,
  removeContainer,
  removeNetwork,
  containerState,
  setDockerRunner,
  resetDockerRunner,
  ProcessError,
  ForeignNameError,
} from '../src/docker/index.js';

afterEach(() => resetDockerRunner());

describe('owned Docker names (PRD AC5)', () => {
  it.each(['net-dojo-sandbox', 'net-dojo-net', 'net-dojo-dind-cache', 'net-dojo-dind-net', 'net-dojo-test-img-d1-a1b2c3', 'net-dojo-test-dind-a1b2c3'])('owns %s', (n) => {
    expect(isOwnedName(n)).toBe(true);
  });

  it.each(['kube-dojo-decoy', 'net-dojo', 'net-dojo-', 'net-dojo-sandbox2', 'net-dojo-other', 'x-net-dojo-sandbox', 'net-dojo-test-', 'NET-DOJO-SANDBOX', 'kind'])(
    'refuses %s without calling docker',
    async (n) => {
      const calls: string[][] = [];
      setDockerRunner(async (_cmd, args) => {
        calls.push(args);
        return { stdout: '', stderr: '', exitCode: 0 };
      });
      expect(isOwnedName(n)).toBe(false);
      await expect(removeContainer(n)).rejects.toBeInstanceOf(ForeignNameError);
      await expect(removeNetwork(n)).rejects.toBeInstanceOf(ForeignNameError);
      expect(calls).toEqual([]);
    },
  );

  it('removes only after an exact-name match and never prunes', async () => {
    const calls: string[][] = [];
    setDockerRunner(async (_cmd, args) => {
      calls.push(args);
      if (args.includes('inspect')) return { stdout: '/net-dojo-sandbox true\n', stderr: '', exitCode: 0 };
      return { stdout: '', stderr: '', exitCode: 0 };
    });
    await removeContainer('net-dojo-sandbox');
    expect(calls.at(-1)).toEqual(['--context', 'default', 'container', 'rm', '--force', 'net-dojo-sandbox']);
    expect(calls.flat()).not.toContain('prune');
  });

  it('adds --context default unless the first argument is --context', async () => {
    const { executeDocker } = await import('../src/docker/index.js');
    const calls: string[][] = [];
    setDockerRunner(async (_cmd, args) => {
      calls.push(args);
      return { stdout: '', stderr: '', exitCode: 0 };
    });
    await executeDocker(['exec', 'net-dojo-sandbox', '/usr/bin/kubectl', '--context', 'x']);
    await executeDocker(['--context', 'default', 'ps']);
    expect(calls[0]!.slice(0, 2)).toEqual(['--context', 'default']);
    expect(calls[1]).toEqual(['--context', 'default', 'ps']);
  });

  it('treats an id-prefix match of another container as absent', async () => {
    setDockerRunner(async () => ({ stdout: '/someone-else false\n', stderr: '', exitCode: 0 }));
    expect(await containerState('net-dojo-sandbox')).toBe('absent');
  });

  it('treats "No such container" as absent and rethrows other errors', async () => {
    setDockerRunner(async () => {
      throw new ProcessError('x', 1, '', 'Error response from daemon: No such container: net-dojo-sandbox');
    });
    expect(await containerState('net-dojo-sandbox')).toBe('absent');
    setDockerRunner(async () => {
      throw new ProcessError('x', 1, '', 'Error response from daemon: image net-dojo-sandbox:latest not found');
    });
    await expect(containerState('net-dojo-sandbox')).rejects.toBeInstanceOf(ProcessError);
    setDockerRunner(async () => {
      throw new ProcessError('x', 1, '', 'permission denied while trying to connect to the Docker daemon socket');
    });
    await expect(containerState('net-dojo-sandbox')).rejects.toBeInstanceOf(ProcessError);
  });

  it('isDockerNotFound matches exact kind/name and Docker 29 formats without matching image not found or wrong names', () => {
    expect(isDockerNotFound('Error response from daemon: network net-dojo-dind-net not found', 'network', 'net-dojo-dind-net')).toBe(true);
    expect(isDockerNotFound('Error response from daemon: network other-net not found', 'network', 'net-dojo-dind-net')).toBe(false);
    expect(isDockerNotFound('Error: No such network: net-dojo-kind', 'network', 'net-dojo-kind')).toBe(true);
    expect(isDockerNotFound('Error: No such volume: net-dojo-dind-cache', 'volume', 'net-dojo-dind-cache')).toBe(true);
    expect(isDockerNotFound('Error response from daemon: get x: no such volume', 'volume', 'x')).toBe(true);
    expect(isDockerNotFound('Error response from daemon: container net-dojo-sandbox not found', 'container', 'net-dojo-sandbox')).toBe(true);
    expect(isDockerNotFound('Error response from daemon: image foo:bar not found', 'container', 'net-dojo-sandbox')).toBe(false);
    expect(isDockerNotFound('Error response from daemon: image foo:bar not found', 'network', 'net-dojo-kind')).toBe(false);
    expect(isDockerNotFound('Error response from daemon: not found', 'network', 'net-dojo-kind')).toBe(false);
    // Regex metacharacters in image refs must be escaped
    expect(isDockerNotFound('Error response from daemon: image docker.io/library/busybox:1.37 not found', 'image', 'docker.io/library/busybox:1.37')).toBe(true);
    expect(isDockerNotFound('Error response from daemon: image dockerXio/library/busybox:1.37 not found', 'image', 'docker.io/library/busybox:1.37')).toBe(false);
  });
});

describe('owned kind cluster names (C-D3)', () => {
  it.each(['net-dojo-k8s', 'net-dojo-test-k8s-a1b2c3'])('owns cluster %s', (n) => {
    expect(isOwnedClusterName(n)).toBe(true);
    expect(() => assertOwnedClusterName(n)).not.toThrow();
  });

  it.each(['kind', 'kube-dojo-1-37', 'net-dojo-k8s2', 'net-dojo-sandbox', 'net-dojo-test-k8s-', 'net-dojo-test-k8s-UPPER', 'x-net-dojo-k8s'])(
    'refuses cluster %s',
    (n) => {
      expect(isOwnedClusterName(n)).toBe(false);
      expect(() => assertOwnedClusterName(n)).toThrow(ForeignNameError);
    },
  );
});
