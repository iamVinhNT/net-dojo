import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';

/** pgrep -fx without a shell; pgrep exits 1 when nothing matches. */
function pgrepExact(pattern: string): string {
  try {
    return execFileSync('pgrep', ['-fx', pattern]).toString().trim();
  } catch {
    return '';
  }
}
import {
  run,
  runStream,
  buildChildEnv,
  ProcessError,
  getEscalationTimerCountForTesting,
  resetEscalationTimerCountForTesting,
} from '../src/tools/exec.js';

describe('tools/exec', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.PATH = '/bin:/usr/bin';
    process.env.HOME = '/home/testuser';
    process.env.DOCKER_HOST = 'unix:///var/run/docker.sock';
    process.env.LANG = 'en_US.UTF-8';
    process.env.TMPDIR = '/tmp';
    process.env.DOCKER_CONFIG = '/home/testuser/.docker';
    process.env.XDG_RUNTIME_DIR = '/run/user/1000';
    process.env.KUBECONFIG = '/sensitive/kubeconfig';
    process.env.KUBE_CONTEXT = 'production-secret';
    process.env.KUBERNETES_SERVICE_HOST = '10.0.0.1';
    process.env.HELM_CONFIG_HOME = '/sensitive/helm';
    process.env.UNRELATED_SECRET = 'supersecret';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('F3: buildChildEnv', () => {
    it('only allows PATH, HOME, DOCKER_HOST, LANG, TMPDIR, DOCKER_CONFIG, XDG_RUNTIME_DIR from parent', () => {
      const env = buildChildEnv();
      expect(env.PATH).toBe('/bin:/usr/bin');
      expect(env.HOME).toBe('/home/testuser');
      expect(env.DOCKER_HOST).toBe('unix:///var/run/docker.sock');
      expect(env.LANG).toBe('en_US.UTF-8');
      expect(env.TMPDIR).toBe('/tmp');
      expect(env.DOCKER_CONFIG).toBe('/home/testuser/.docker');
      expect(env.XDG_RUNTIME_DIR).toBe('/run/user/1000');

      expect(env.KUBECONFIG).toBeUndefined();
      expect(env.KUBE_CONTEXT).toBeUndefined();
      expect(env.KUBERNETES_SERVICE_HOST).toBeUndefined();
      expect(env.HELM_CONFIG_HOME).toBeUndefined();
      expect(env.UNRELATED_SECRET).toBeUndefined();
    });

    it('never copies NET_DOJO_TTYD_CREDENTIAL from parent process.env when no overrides are given', () => {
      process.env.NET_DOJO_TTYD_CREDENTIAL = 'netdojo:parent-secret';
      const env = buildChildEnv();
      expect(env.NET_DOJO_TTYD_CREDENTIAL).toBeUndefined();
    });

    it('allows valid overrides from the allow-list', () => {
      const env = buildChildEnv({
        TMPDIR: '/custom/tmp',
        DOCKER_CONFIG: '/custom/docker',
        NET_DOJO_TTYD_CREDENTIAL: 'netdojo:test-cred',
      });
      expect(env.TMPDIR).toBe('/custom/tmp');
      expect(env.DOCKER_CONFIG).toBe('/custom/docker');
      expect(env.NET_DOJO_TTYD_CREDENTIAL).toBe('netdojo:test-cred');
    });

    it('throws when an override key is not in the allow-list', () => {
      expect(() => buildChildEnv({ CUSTOM_VAR: 'val' })).toThrow(
        /not in the allowed list/i
      );
      expect(() => buildChildEnv({ LD_PRELOAD: '/evil.so' })).toThrow(
        /not in the allowed list/i
      );
    });

    it('allows KIND_EXPERIMENTAL_DOCKER_NETWORK only as an override naming a net-dojo network', () => {
      process.env.KIND_EXPERIMENTAL_DOCKER_NETWORK = 'kind';
      expect(buildChildEnv().KIND_EXPERIMENTAL_DOCKER_NETWORK).toBeUndefined();
      expect(
        buildChildEnv({ KIND_EXPERIMENTAL_DOCKER_NETWORK: 'net-dojo-kind' }).KIND_EXPERIMENTAL_DOCKER_NETWORK
      ).toBe('net-dojo-kind');
      expect(
        buildChildEnv({ KIND_EXPERIMENTAL_DOCKER_NETWORK: 'net-dojo-test-kind-1a2b' }).KIND_EXPERIMENTAL_DOCKER_NETWORK
      ).toBe('net-dojo-test-kind-1a2b');
      for (const bad of [
        'kind',
        'kube-dojo-kind',
        'net-dojo-',
        'net-dojo-kind x',
        'net-dojo-kind\n',
        '',
        'net-dojo-net',
        'net-dojo-dind-net',
        `net-dojo-test-${'a'.repeat(60)}`,
      ]) {
        expect(() => buildChildEnv({ KIND_EXPERIMENTAL_DOCKER_NETWORK: bad })).toThrow(
          /KIND_EXPERIMENTAL_DOCKER_NETWORK/
        );
      }
      delete process.env.KIND_EXPERIMENTAL_DOCKER_NETWORK;
    });

    it('throws when an override key matches KUBE or HELM case-insensitively', () => {
      expect(() => buildChildEnv({ KUBECONFIG: '/bad' })).toThrow(/forbidden.*KUBE|HELM/i);
      expect(() => buildChildEnv({ kubeconfig: '/bad' })).toThrow(/forbidden.*KUBE|HELM/i);
      expect(() => buildChildEnv({ Kubeconfig: '/bad' })).toThrow(/forbidden.*KUBE|HELM/i);
      expect(() => buildChildEnv({ KUBE_TOKEN: 'bad' })).toThrow(/forbidden.*KUBE|HELM/i);
      expect(() => buildChildEnv({ helm_home: 'bad' })).toThrow(/forbidden.*KUBE|HELM/i);
    });
  });

  describe('F2 and F7: run', () => {
    it('executes a binary without a shell and captures stdout', async () => {
      const result = await run('/bin/echo', ['hello', 'world']);
      expect(result.stdout.trim()).toBe('hello world');
      expect(result.exitCode).toBe(0);
    });

    it('does not leak parent KUBECONFIG or KUBE/HELM variables to child process', async () => {
      const result = await run('/usr/bin/env', []);
      const lines = result.stdout.split('\n');
      const envKeys = lines
        .map((l) => l.split('=')[0])
        .filter((k): k is string => typeof k === 'string' && k.length > 0);

      expect(envKeys).toContain('PATH');
      expect(envKeys).not.toContain('KUBECONFIG');
      expect(envKeys.some((k) => k.startsWith('KUBE'))).toBe(false);
      expect(envKeys.some((k) => k.startsWith('HELM'))).toBe(false);
      expect(envKeys).not.toContain('UNRELATED_SECRET');
    });

    it('F7: ProcessError message contains only tool basename and exit code/signal, not arguments or stderr', async () => {
      try {
        await run('/bin/sh', ['-c', 'echo "super_secret_err" >&2; exit 42', '--token=SUPERSECRET']);
        expect.unreachable('Should have thrown ProcessError');
      } catch (err) {
        expect(err).toBeInstanceOf(ProcessError);
        const pErr = err as ProcessError;
        expect(pErr.exitCode).toBe(42);
        expect(pErr.message).toBe('sh exited with code 42');
        expect(pErr.message).not.toContain('--token=SUPERSECRET');
        expect(pErr.message).not.toContain('super_secret_err');
        expect(pErr.stderr).toContain('super_secret_err');
      }
    });

    it('F2: kills whole process group on timeout so grandchildren die and leaves no process', async () => {
      await expect(
        run('/bin/sh', ['-c', 'sleep 71 & wait'], { timeoutMs: 200 })
      ).rejects.toThrow();

      // Give 50ms for kernel process group reaping
      await new Promise((r) => setTimeout(r, 50));
      const res = pgrepExact('sleep 71');
      expect(res).toBe('');
    });

    it('Round 1: a timeout is flagged on the ProcessError even when the signal is lost', async () => {
      // The child handles SIGTERM and exits with code 3: close reports (3, null), no signal.
      const err = await run('/bin/sh', ['-c', 'trap "exit 3" TERM; sleep 4 & wait'], { timeoutMs: 200 }).catch(
        (e: unknown) => e
      );
      expect(err).toBeInstanceOf(ProcessError);
      expect((err as ProcessError).timedOut).toBe(true);
      expect((err as ProcessError).exitCode).toBe(1);
    });

    it('Round 1: an ordinary non-zero exit is not flagged as a timeout', async () => {
      const err = await run('/bin/sh', ['-c', 'exit 5']).catch((e: unknown) => e);
      expect((err as ProcessError).exitCode).toBe(5);
      expect((err as ProcessError).timedOut).toBeFalsy();
    });

    it('F2: enforces timeout even when child ignores SIGTERM', async () => {
      const start = Date.now();
      await expect(
        run('/bin/sh', ['-c', 'trap "" TERM; sleep 4'], { timeoutMs: 200 })
      ).rejects.toThrow();
      const elapsed = Date.now() - start;
      // Should terminate via SIGKILL escalation well before 4 seconds
      expect(elapsed).toBeLessThan(1500);

      // Verify no leftover process
      const res = pgrepExact('sleep 4');
      expect(res).toBe('');
    });

    it('supports abort signal to cancel process', async () => {
      const controller = new AbortController();
      const promise = run('/bin/sleep', ['5'], { signal: controller.signal });
      controller.abort();
      await expect(promise).rejects.toThrow();
    });
  });

  describe('F1: runStream', () => {
    it('returns an awaitable handle exposing child and promise', async () => {
      const stdoutLines: string[] = [];
      const stderrLines: string[] = [];

      const handle = runStream(
        '/bin/sh',
        ['-c', 'echo "line1"; echo "err1" >&2; echo "line2"'],
        {
          onStdout: (l) => stdoutLines.push(l),
          onStderr: (l) => stderrLines.push(l),
        }
      );

      expect(handle.child).toBeDefined();
      expect(handle.promise).toBeDefined();
      expect(typeof handle.then).toBe('function');

      const exitCode = await handle;
      expect(exitCode).toBe(0);
      expect(stdoutLines).toEqual(['line1', 'line2']);
      expect(stderrLines).toEqual(['err1']);
    });

    it('F1: rejects cleanly on nonexistent binary without uncaught exception', async () => {
      const handle = runStream('/nonexistent-binary-path-12345', []);
      await expect(handle).rejects.toThrow();
    });

    it('F1: drains stderr when child writes >64 KB and only onStdout is provided', async () => {
      const stdoutLines: string[] = [];
      // Generates ~100 KB on stderr (exceeding default 64 KB pipe buffer)
      const handle = runStream(
        '/bin/sh',
        ['-c', 'head -c 100000 /dev/zero | tr "\\0" x >&2; echo "done"'],
        {
          onStdout: (l) => stdoutLines.push(l),
          timeoutMs: 2000,
        }
      );

      const exitCode = await handle;
      expect(exitCode).toBe(0);
      expect(stdoutLines).toContain('done');
    });

    it('F1: enforces timeout on child that ignores SIGTERM via SIGKILL escalation', async () => {
      const start = Date.now();
      const handle = runStream(
        '/bin/sh',
        ['-c', 'trap "" TERM; sleep 4'],
        { timeoutMs: 200 }
      );

      await expect(handle).rejects.toThrow();
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(1500);

      const res = pgrepExact('sleep 4');
      expect(res).toBe('');
    });

    it('F1: aborts cleanly in the middle when abort signal is triggered', async () => {
      const controller = new AbortController();
      const handle = runStream(
        '/bin/sleep',
        ['5'],
        { signal: controller.signal }
      );

      setTimeout(() => controller.abort(), 100);
      await expect(handle).rejects.toThrow();
    });
  });

  describe('Task 3c (c): kill escalation guard and process group existence probe', () => {
    it('timeout followed by abort starts only one escalation (run), counted by the exec module itself', async () => {
      resetEscalationTimerCountForTesting();
      const controller = new AbortController();
      const promise = run('/bin/sh', ['-c', 'trap "" TERM; sleep 5'], {
        timeoutMs: 100,
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(), 120);

      await expect(promise).rejects.toThrow();
      expect(getEscalationTimerCountForTesting()).toBe(1);
    }, 10_000);

    it('timeout followed by abort starts only one escalation (runStream)', async () => {
      resetEscalationTimerCountForTesting();
      const controller = new AbortController();
      const handle = runStream('/bin/sh', ['-c', 'trap "" TERM; sleep 5'], {
        timeoutMs: 100,
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(), 120);

      await expect(handle).rejects.toThrow();
      expect(getEscalationTimerCountForTesting()).toBe(1);
    }, 10_000);

    it('a child that exits normally gets no signal, no probe and no escalation', async () => {
      resetEscalationTimerCountForTesting();
      const killSpy = vi.spyOn(process, 'kill');
      try {
        await run('/bin/echo', ['fast']);
        await runStream('/bin/echo', ['fast']);
        expect(killSpy).not.toHaveBeenCalled();
        expect(getEscalationTimerCountForTesting()).toBe(0);
      } finally {
        killSpy.mockRestore();
      }
    }, 10_000);

    it('documented boundary: a background grandchild of a normally exiting child is not killed', async () => {
      const killSpy = vi.spyOn(process, 'kill');
      let grandchild = 0;
      try {
        const result = await run('/bin/sh', ['-c', 'sleep 30 >/dev/null 2>&1 & echo $!'], { timeoutMs: 5_000 });
        grandchild = Number(result.stdout.trim());
        expect(grandchild).toBeGreaterThan(0);
        expect(killSpy).not.toHaveBeenCalled();
      } finally {
        killSpy.mockRestore();
      }
      // Still alive after run settled: signal 0 succeeds. Then clean it up.
      expect(() => process.kill(grandchild, 0)).not.toThrow();
      process.kill(grandchild, 'SIGKILL');
    }, 10_000);

    it('child exiting before escalation never gets SIGKILL', async () => {
      const killSpy = vi.spyOn(process, 'kill');
      try {
        await run('/bin/echo', ['fast']);

        const sigkillCalls = killSpy.mock.calls.filter(
          (call) => call[1] === 'SIGKILL'
        );
        expect(sigkillCalls.length).toBe(0);
      } finally {
        killSpy.mockRestore();
      }
    });

    it('does not signal a process group that is already gone (ESRCH)', async () => {
      const killSpy = vi.spyOn(process, 'kill');
      try {
        await expect(
          run('/bin/sleep', ['10'], { timeoutMs: 50 })
        ).rejects.toThrow();

        const probeCalls = killSpy.mock.calls.filter((call) => call[1] === 0);
        expect(probeCalls.length).toBeGreaterThanOrEqual(1);
      } finally {
        killSpy.mockRestore();
      }
    });
  });

  describe('input option', () => {
    it('passes input string to child stdin', async () => {
      const result = await run('/bin/cat', [], { input: 'hello\nstdin\n' });
      expect(result.stdout).toBe('hello\nstdin\n');
      expect(result.exitCode).toBe(0);
    });

    it('handles empty input string', async () => {
      const result = await run('/bin/cat', [], { input: '' });
      expect(result.stdout).toBe('');
      expect(result.exitCode).toBe(0);
    });

    it('does not throw when child exits before reading stdin', async () => {
      const result = await run('/bin/true', [], { input: 'ignored\n'.repeat(1000) });
      expect(result.exitCode).toBe(0);
    });
  });
});
