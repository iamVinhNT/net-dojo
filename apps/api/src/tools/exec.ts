import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { assertLocalDockerHost, DockerHostError } from '../docker/host.js';

/**
 * Process execution engine for Net Dojo.
 * The ONLY place that spawns child processes.
 *
 * Process group isolation note:
 * Processes are spawned detached (detached: true), so each child leads its own process group.
 * When this module kills, it kills the whole group (kill(-pid)): SIGTERM first, then SIGKILL
 * after 200 ms if the group is still alive.
 *
 * Boundaries of that behaviour:
 * 1. The group kill happens on timeout, abort and output cap (run's maxBuffer) only.
 * 2. A background grandchild of a child that exits normally is NOT killed; it keeps running
 *    after run/runStream settle.
 * 3. A grandchild that holds stdout or stderr open keeps the call waiting (no 'close' event)
 *    until the timeout fires; runStream has no default timeout.
 * 4. A grandchild that calls setsid(2) or setpgid(2) leaves the group and escapes the group kill.
 * 5. Post-close kill: after a timeout, abort or cap, once the child has been reaped, the group is
 *    probed (kill(-pid, 0)) and SIGKILLed only if a member is still alive. Between the reap and
 *    that kill there is a small pid-reuse window: if the pid wrapped and an unrelated process became
 *    a group leader with that id in the meantime, it could be signalled. When the child exited
 *    normally on its own (no timeout, abort or cap) no post-close probe or kill is sent at all.
 *    killProcessGroup falls back to kill(pid) when the group kill returns EPERM; the same
 *    pid-reuse window applies to that fallback.
 */

/**
 * Test-only bookkeeping: the number of kill escalations started (one SIGTERM plus one SIGKILL
 * timer each) since the last reset. Read-only for production; it changes no behaviour.
 */
let escalationTimerCountForTesting = 0;

export function getEscalationTimerCountForTesting(): number {
  return escalationTimerCountForTesting;
}

export function resetEscalationTimerCountForTesting(): void {
  escalationTimerCountForTesting = 0;
}

const ALLOWED_ENV_VARS = [
  'PATH',
  'HOME',
  'DOCKER_HOST',
  'LANG',
  'TMPDIR',
  'DOCKER_CONFIG',
  'XDG_RUNTIME_DIR',
] as const;

const OVERRIDE_ONLY_ENV_VARS = [
  'NET_DOJO_TTYD_CREDENTIAL',
  'KIND_EXPERIMENTAL_DOCKER_NETWORK',
] as const;

// D7: kind joins only its own network (or an integration-test one), never the shared `kind`
// network or another app network such as net-dojo-net. Test pattern copied from docker/index.ts,
// which imports this module.
const KIND_NETWORK_RE = /^(net-dojo-kind|net-dojo-test-[a-z0-9][a-z0-9-]{0,40})$/;

const ALLOWED_OVERRIDE_ENV_SET = new Set<string>([
  ...ALLOWED_ENV_VARS,
  ...OVERRIDE_ONLY_ENV_VARS,
]);

/**
 * Note: Callers must filter stdout and stderr before displaying them to users
 * (e.g. to prevent leaking tokens, kubeconfig paths, or Secret content).
 */
export class ProcessError extends Error {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly signal?: NodeJS.Signals | null;
  /** True when the process was killed because it ran past its timeout (exitCode is then a placeholder 1). */
  readonly timedOut?: boolean;

  constructor(
    message: string,
    exitCode: number,
    stdout: string,
    stderr: string,
    signal?: NodeJS.Signals | null,
    timedOut?: boolean
  ) {
    super(message);
    this.name = 'ProcessError';
    this.exitCode = exitCode;
    this.stdout = stdout;
    this.stderr = stderr;
    this.signal = signal;
    this.timedOut = timedOut;
  }
}

export interface RunOptions {
  timeoutMs?: number;
  maxBuffer?: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  cwd?: string;
  input?: string;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface StreamOptions extends RunOptions {
  onStdout?: (line: string) => void;
  onStderr?: (line: string) => void;
}

export interface StreamHandle extends Promise<number> {
  readonly child: ChildProcess;
  readonly promise: Promise<number>;
}

/**
 * Builds a strict child process environment.
 * Allows only: PATH, HOME, DOCKER_HOST, LANG, TMPDIR, DOCKER_CONFIG, XDG_RUNTIME_DIR
 * from parent process.env, plus NET_DOJO_TTYD_CREDENTIAL and KIND_EXPERIMENTAL_DOCKER_NETWORK
 * from explicit overrides only (the latter must be net-dojo-kind or a net-dojo-test-* name).
 * Strips KUBECONFIG and any variable starting with KUBE or HELM.
 * Any override key outside the allow-list throws, and any override key matching
 * KUBE or HELM case-insensitively throws.
 * A DOCKER_HOST that is set to anything but a unix:// socket throws DockerHostError
 * (code DOCKER_HOST_NOT_LOCAL), so no process spawns against a remote Docker daemon.
 *
 * Note: exec.ts stays generic; the kubectl, helm and kind wrappers (Task 7)
 * will enforce that every call carries --kubeconfig.
 */
export function buildChildEnv(overrides?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};

  for (const key of ALLOWED_ENV_VARS) {
    const val = process.env[key];
    if (val !== undefined) {
      env[key] = val;
    }
  }

  if (overrides) {
    for (const [key, val] of Object.entries(overrides)) {
      if (/^(kube|helm)/i.test(key)) {
        throw new Error(
          `Environment override "${key}" is forbidden: cannot set KUBE or HELM variables`
        );
      }
      if (!ALLOWED_OVERRIDE_ENV_SET.has(key)) {
        throw new Error(
          `Environment override "${key}" is not in the allowed list: ${[...ALLOWED_OVERRIDE_ENV_SET].join(', ')}`
        );
      }
      if (key === 'KIND_EXPERIMENTAL_DOCKER_NETWORK' && !KIND_NETWORK_RE.test(val)) {
        throw new Error(
          `Environment override KIND_EXPERIMENTAL_DOCKER_NETWORK must be net-dojo-kind or a net-dojo-test-* name`
        );
      }
      env[key] = val;
    }
  }

  // Every process that inherits this environment (kind, docker) must talk to the local daemon.
  assertLocalDockerHost(env.DOCKER_HOST);

  return env;
}

function isProcessGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') {
      return false;
    }
    // EPERM means process group exists; treat as present
    return true;
  }
}

function killProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
      try {
        process.kill(pid, signal);
      } catch {
        // ignore
      }
    }
  }
}

function formatProcessErrorMessage(
  toolPath: string,
  exitCode: number | null,
  signal: NodeJS.Signals | null
): string {
  const toolName = path.basename(toolPath);
  if (signal) {
    return `${toolName} exited with signal ${signal}`;
  }
  return `${toolName} exited with code ${exitCode ?? 1}`;
}

/**
 * The ONLY place that spawns processes.
 * Spawns child detached to manage process groups so grandchildren are killed.
 * Default timeout is 30 seconds; maxBuffer is 10 MB.
 */
export function run(
  toolPath: string,
  args: string[],
  options: RunOptions = {}
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? 30_000;
    const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024;
    const childEnv = buildChildEnv(options.env);

    let child: ChildProcess;
    try {
      child = spawn(toolPath, args, {
        cwd: options.cwd,
        env: childEnv,
        detached: true,
        shell: false,
        stdio: [options.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      const msg = formatProcessErrorMessage(toolPath, 1, null);
      return reject(new ProcessError(msg, 1, '', String(err)));
    }

    if (options.input !== undefined && child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE if child exits before reading all stdin
      });
      child.stdin.end(options.input);
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutLen = 0;
    let stderrLen = 0;
    let timedOut = false;
    let aborted = false;
    let maxBufferExceeded = false;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let escalationStarted = false;
    let escalationTimer: NodeJS.Timeout | undefined;

    const escalate = () => {
      if (escalationStarted || !child.pid) return;
      escalationStarted = true;
      escalationTimerCountForTesting++;
      killProcessGroup(child.pid, 'SIGTERM');
      escalationTimer = setTimeout(() => {
        escalationTimer = undefined;
        if (child.pid && isProcessGroupAlive(child.pid)) {
          killProcessGroup(child.pid, 'SIGKILL');
        }
      }, 200);
      escalationTimer.unref();
    };

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (escalationTimer) {
        clearTimeout(escalationTimer);
        escalationTimer = undefined;
      }
      if (options.signal && onAbort) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      aborted = true;
      escalate();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    if (timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        escalate();
      }, timeoutMs);
      timeoutTimer.unref();
    }

    if (child.stdout) {
      child.stdout.on('data', (chunk: Buffer) => {
        stdoutLen += chunk.length;
        if (stdoutLen > maxBuffer) {
          maxBufferExceeded = true;
          escalate();
        } else {
          stdoutChunks.push(chunk);
        }
      });
    }

    if (child.stderr) {
      child.stderr.on('data', (chunk: Buffer) => {
        stderrLen += chunk.length;
        if (stderrLen > maxBuffer) {
          maxBufferExceeded = true;
          escalate();
        } else {
          stderrChunks.push(chunk);
        }
      });
    }

    child.on('error', (err) => {
      cleanup();
      const outStr = Buffer.concat(stdoutChunks).toString('utf8');
      const errStr = Buffer.concat(stderrChunks).toString('utf8') || err.message;
      const msg = formatProcessErrorMessage(toolPath, 1, null);
      reject(new ProcessError(msg, 1, outStr, errStr));
    });

    child.on('close', (code, signal) => {
      cleanup();
      // Ensure group kill is finished on abnormal termination only if group is still alive
      if ((timedOut || aborted || maxBufferExceeded) && child.pid) {
        if (isProcessGroupAlive(child.pid)) {
          killProcessGroup(child.pid, 'SIGKILL');
        }
      }

      const outStr = Buffer.concat(stdoutChunks).toString('utf8');
      const errStr = Buffer.concat(stderrChunks).toString('utf8');

      if (timedOut) {
        const msg = formatProcessErrorMessage(toolPath, null, signal ?? 'SIGTERM');
        return reject(new ProcessError(msg, 1, outStr, errStr, signal, true));
      }

      if (aborted) {
        const msg = formatProcessErrorMessage(toolPath, null, signal ?? 'SIGTERM');
        return reject(new ProcessError(msg, 1, outStr, errStr, signal));
      }

      if (maxBufferExceeded) {
        const msg = formatProcessErrorMessage(toolPath, 1, signal);
        return reject(new ProcessError(msg, 1, outStr, `maxBuffer exceeded (${maxBuffer} bytes)`));
      }

      if (code === 0 && !signal) {
        return resolve({
          stdout: outStr,
          stderr: errStr,
          exitCode: 0,
        });
      }

      const exitCode = typeof code === 'number' ? code : 1;
      const msg = formatProcessErrorMessage(toolPath, exitCode, signal);
      reject(new ProcessError(msg, exitCode, outStr, errStr, signal));
    });
  });
}

/**
 * Spawns a long-running process for streaming output line-by-line.
 * Returns an awaitable StreamHandle exposing .child, .promise, and resolving to exit code.
 * Always drains stdout and stderr even without callbacks.
 */
// A throwing line callback must not become an uncaught exception.
const safeLineHandler = (cb: (line: string) => void) => (line: string) => { try { cb(line); } catch { /* ignored */ } };

export function runStream(
  toolPath: string,
  args: string[],
  options: StreamOptions = {}
): StreamHandle {
  const timeoutMs = options.timeoutMs ?? 0;
  const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024;
  let childEnv: Record<string, string>;
  try {
    childEnv = buildChildEnv(options.env);
  } catch (err) {
    if (!(err instanceof DockerHostError)) throw err;
    // Fails before spawning, as a rejected handle like every other start failure.
    const rejectedPromise = Promise.reject(err);
    rejectedPromise.catch(() => {});
    return Object.assign(rejectedPromise, {
      child: null as unknown as ChildProcess,
      promise: rejectedPromise,
    }) as StreamHandle;
  }

  let child: ChildProcess;
  try {
    child = spawn(toolPath, args, {
      cwd: options.cwd,
      env: childEnv,
      detached: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const msg = formatProcessErrorMessage(toolPath, 1, null);
    const pErr = new ProcessError(msg, 1, '', String(err));
    const rejectedPromise = Promise.reject(pErr);
    // Suppress unhandled rejection warning before caller awaits
    rejectedPromise.catch(() => {});
    return Object.assign(rejectedPromise, {
      child: null as unknown as ChildProcess,
      promise: rejectedPromise,
    }) as StreamHandle;
  }

  const promise = new Promise<number>((resolve, reject) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutLen = 0;
    let stderrLen = 0;
    let timedOut = false;
    let aborted = false;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let escalationStarted = false;
    let escalationTimer: NodeJS.Timeout | undefined;

    const escalate = () => {
      if (escalationStarted || !child.pid) return;
      escalationStarted = true;
      escalationTimerCountForTesting++;
      killProcessGroup(child.pid, 'SIGTERM');
      escalationTimer = setTimeout(() => {
        escalationTimer = undefined;
        if (child.pid && isProcessGroupAlive(child.pid)) {
          killProcessGroup(child.pid, 'SIGKILL');
        }
      }, 200);
      escalationTimer.unref();
    };

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (escalationTimer) {
        clearTimeout(escalationTimer);
        escalationTimer = undefined;
      }
      if (options.signal && onAbort) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      aborted = true;
      escalate();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    if (timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        escalate();
      }, timeoutMs);
      timeoutTimer.unref();
    }

    // Always drain stdout
    if (child.stdout) {
      if (options.onStdout) {
        const rl = readline.createInterface({ input: child.stdout });
        rl.on('line', safeLineHandler(options.onStdout));
      } else {
        child.stdout.resume();
      }
      child.stdout.on('data', (chunk: Buffer) => {
        stdoutLen += chunk.length;
        if (stdoutLen <= maxBuffer) {
          stdoutChunks.push(chunk);
        }
      });
    }

    // Always drain stderr
    if (child.stderr) {
      if (options.onStderr) {
        const rl = readline.createInterface({ input: child.stderr });
        rl.on('line', safeLineHandler(options.onStderr));
      } else {
        child.stderr.resume();
      }
      child.stderr.on('data', (chunk: Buffer) => {
        stderrLen += chunk.length;
        if (stderrLen <= maxBuffer) {
          stderrChunks.push(chunk);
        }
      });
    }

    // Attach error listener immediately to prevent uncaught exceptions
    child.on('error', (err) => {
      cleanup();
      const outStr = Buffer.concat(stdoutChunks).toString('utf8');
      const errStr = Buffer.concat(stderrChunks).toString('utf8') || err.message;
      const msg = formatProcessErrorMessage(toolPath, 1, null);
      reject(new ProcessError(msg, 1, outStr, errStr));
    });

    child.on('close', (code, signal) => {
      cleanup();
      if ((timedOut || aborted) && child.pid) {
        if (isProcessGroupAlive(child.pid)) {
          killProcessGroup(child.pid, 'SIGKILL');
        }
      }

      const outStr = Buffer.concat(stdoutChunks).toString('utf8');
      const errStr = Buffer.concat(stderrChunks).toString('utf8');

      if (timedOut) {
        const msg = formatProcessErrorMessage(toolPath, null, signal ?? 'SIGTERM');
        return reject(new ProcessError(msg, 1, outStr, errStr, signal, true));
      }

      if (aborted) {
        const msg = formatProcessErrorMessage(toolPath, null, signal ?? 'SIGTERM');
        return reject(new ProcessError(msg, 1, outStr, errStr, signal));
      }

      if (code === 0 && !signal) {
        return resolve(0);
      }

      const exitCode = typeof code === 'number' ? code : 1;
      const msg = formatProcessErrorMessage(toolPath, exitCode, signal);
      reject(new ProcessError(msg, exitCode, outStr, errStr, signal));
    });
  });

  promise.catch(() => {}); // a dropped handle must not crash the API; awaiting callers still see the rejection

  const handle = Object.assign(promise, {
    child,
    promise,
  }) as StreamHandle;

  return handle;
}
