import { afterEach, describe, expect, it } from 'vitest';
import {
  ForeignNameError,
  ProcessError,
  resetDockerRunner,
  setDockerRunner,
} from '../src/docker/index.js';
import {
  buildEnvoyGatewayApplyArgv,
  buildEnvoyGatewayWaitArgv,
  installEnvoyGateway,
} from '../src/env/gateway.js';
import { importImages, resetKindRunner, setKindRunner } from '../src/env/k8s.js';

describe('env/gateway', () => {
  afterEach(() => {
    resetDockerRunner();
    resetKindRunner();
  });

  it('produces exact kubectl apply and wait argv in workstation as uid 1000:1000 (C-D7)', () => {
    expect(buildEnvoyGatewayApplyArgv('net-dojo-workstation')).toEqual([
      'exec',
      '--user',
      '1000:1000',
      'net-dojo-workstation',
      '/usr/local/bin/kubectl',
      '--kubeconfig',
      '/etc/net-dojo/kubeconfig',
      'apply',
      '--server-side',
      '-f',
      '/usr/local/share/net-dojo/envoy-gateway-install.yaml',
    ]);

    expect(buildEnvoyGatewayWaitArgv('net-dojo-workstation', 120)).toEqual([
      'exec',
      '--user',
      '1000:1000',
      'net-dojo-workstation',
      '/usr/local/bin/kubectl',
      '--kubeconfig',
      '/etc/net-dojo/kubeconfig',
      '-n',
      'envoy-gateway-system',
      'wait',
      '--for=condition=Available',
      'deployment/envoy-gateway',
      '--timeout=120s',
    ]);
  });

  it('refuses foreign workstation container names', async () => {
    let called = false;
    setDockerRunner(async () => {
      called = true;
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    await expect(installEnvoyGateway({ container: 'kube-dojo-workstation' })).rejects.toThrow(
      ForeignNameError,
    );
    await expect(installEnvoyGateway({ container: 'other-container' })).rejects.toThrow(
      ForeignNameError,
    );
    expect(called).toBe(false);
  });

  it('runs apply then wait in order and is idempotent', async () => {
    const calls: string[][] = [];
    setDockerRunner(async (_cmd, fullArgs) => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      calls.push(args);
      return { exitCode: 0, stdout: 'ok\n', stderr: '' };
    });

    await installEnvoyGateway({ container: 'net-dojo-test-ws-1', waitTimeoutMs: 60_000 });
    await installEnvoyGateway({ container: 'net-dojo-test-ws-1', waitTimeoutMs: 60_000 });

    expect(calls).toHaveLength(4);
    expect(calls[0]).toEqual(buildEnvoyGatewayApplyArgv('net-dojo-test-ws-1'));
    expect(calls[1]).toEqual(buildEnvoyGatewayWaitArgv('net-dojo-test-ws-1', 60));
    expect(calls[2]).toEqual(buildEnvoyGatewayApplyArgv('net-dojo-test-ws-1'));
    expect(calls[3]).toEqual(buildEnvoyGatewayWaitArgv('net-dojo-test-ws-1', 60));
  });

  it('throws a clear error when apply or wait fails', async () => {
    setDockerRunner(async (_cmd, fullArgs) => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args.includes('apply')) {
        throw new ProcessError('docker exec failed', 1, '', 'connection refused');
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    await expect(installEnvoyGateway({ container: 'net-dojo-workstation' })).rejects.toThrow(
      /Failed to apply Envoy Gateway manifest.*connection refused/,
    );

    setDockerRunner(async (_cmd, fullArgs) => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args.includes('wait')) {
        throw new ProcessError('docker exec failed', 1, '', 'timed out waiting for the condition');
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    await expect(
      installEnvoyGateway({ container: 'net-dojo-workstation', waitTimeoutMs: 30_000 }),
    ).rejects.toThrow(/did not become Available within 30s.*timed out waiting/);
  });

  it('importImages passes --index-name to ctr import when pulled by digest and succeeds with empty stdout', async () => {
    const pinnedDigest = 'sha256:c2243d43518bed91d3ed8c2db849a4b7a14ac9b96eb019f2ab104bb1ca8572b1';
    const ref = 'docker.io/envoyproxy/gateway:v1.10.0';
    const pinnedRef = `${ref}@${pinnedDigest}`;
    const ctrImports: string[][] = [];

    setDockerRunner(async (_cmd, fullArgs) => {
      const args = fullArgs[0] === '--context' ? fullArgs.slice(2) : fullArgs;
      if (args[0] === 'context' && args[1] === 'inspect') {
        return { exitCode: 0, stdout: 'unix:///var/run/docker.sock\n', stderr: '' };
      }
      if (args[0] === 'image' && args[1] === 'inspect') {
        const target = args[args.length - 1];
        if (target === ref) {
          return { exitCode: 1, stdout: '', stderr: 'No such image' };
        }
        if (target === pinnedRef) {
          return { exitCode: 0, stdout: JSON.stringify([`docker.io/envoyproxy/gateway@${pinnedDigest}`]), stderr: '' };
        }
      }
      if (args[0] === 'exec' && args[2] === 'ctr' && args[6] === 'import') {
        ctrImports.push(args);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'exec' && args[2] === 'crictl') {
        return {
          exitCode: 0,
          stdout: 'IMAGE                           TAG     IMAGE ID\ndocker.io/envoyproxy/gateway    v1.10.0 abc\n',
          stderr: '',
        };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    setKindRunner({
      toolBinaryAbsent: () => false,
      toolPath: () => '/fake/kind',
      run: async (_bin, args) => {
        if (args[0] === 'get' && args[1] === 'nodes') {
          return { exitCode: 0, stdout: 'net-dojo-k8s-control-plane\n', stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    });

    await importImages(undefined, {
      images: [{ name: 'envoy-gateway', ref, digest: pinnedDigest, use: ['kind'] }],
    });

    expect(ctrImports).toHaveLength(1);
    expect(ctrImports[0]).toContain('--local');
    expect(ctrImports[0]).toContain('--index-name');
    expect(ctrImports[0]).toContain(ref);
  });
});
