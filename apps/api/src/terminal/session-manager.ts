import crypto from 'node:crypto';
import * as net from 'node:net';
import {
  MAX_TERMINAL_SESSIONS,
  NodeName,
  type EnvName,
  type TerminalSessionSummary,
} from '@net-dojo/shared';
import {
  assertOwnedName,
  containerState,
  executeDocker,
  ProcessError,
  type ContainerState,
} from '../docker/index.js';
import { SANDBOX_CONTAINER, SANDBOX_NETWORK } from '../env/sandbox.js';
import { getLabRuntime, withSandboxLock, type LabRuntime } from '../labs/runtime/index.js';
import {
  EnvNotReadyError,
  TerminalBadRequestError,
  TerminalBusyError,
  TerminalStartFailedError,
} from './errors.js';
import { getExamEngine, type ExamOwner } from '../exam/index.js';

export const BASE_TTYD_PORT = 7681;
export const MAX_TTYD_PORT = 7780;
export const MAX_SOCKETS_PER_SESSION = 4;
export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const DEFAULT_HARD_TIMEOUT_MS = 8 * 60 * 60 * 1000;
const RUNNING_CACHE_TTL_MS = 5000;
const TTYD_READY_TIMEOUT_MS = 5000;

const TTYD_BIN = '/usr/local/bin/ttyd';
const TTYD_WRAPPER_BIN = '/usr/local/lib/net-dojo/ttyd-wrapper';
const TTYD_CREDENTIAL_ENV = 'NET_DOJO_TTYD_CREDENTIAL';
const PKILL_BIN = '/usr/bin/pkill';

export interface TerminalSession {
  readonly id: string;
  readonly env: EnvName;
  readonly node: string;
  readonly containerName: string;
  readonly networkName: string;
  readonly token: string;
  readonly credential: string;
  ip: string;
  readonly port: number;
  readonly createdAt: string;
  lastActivityAt: number;
  readonly activeSockets: Set<net.Socket>;
  readonly idleTimeoutMs: number;
  readonly hardTimeoutMs: number;
  idleTimer?: NodeJS.Timeout;
  hardTimer?: NodeJS.Timeout;
  closed?: boolean;
  lastRunningCheckAt?: number;
  lastRunningStatus?: 'running' | 'stopped';
}

export type TerminalSessionListItem = Omit<TerminalSessionSummary, 'token'>;

export interface StartSessionOptions {
  runtime?: LabRuntime;
  /** The running exam, when it owns the sandbox (docs/ARCHITECTURE.md "Chủ của sandbox"). */
  examOwner?: () => ExamOwner | null;
  networkName?: string;
  waitForTtyd?: (ip: string, port: number) => Promise<boolean>;
  idleTimeoutMs?: number;
  hardTimeoutMs?: number;
}

export interface DockerTerminalOps {
  containerState: (containerName: string) => Promise<ContainerState>;
  containerIp: (containerName: string, networkName: string) => Promise<string>;
  execDetached: (containerName: string, argv: string[], env?: Record<string, string>) => Promise<void>;
  killTtyd: (containerName: string, ip: string, port: number) => Promise<void>;
}

async function defaultContainerIp(containerName: string, networkName: string): Promise<string> {
  assertOwnedName(containerName);
  assertOwnedName(networkName);
  const res = await executeDocker(
    [
      'inspect',
      '--format',
      `{{with index .NetworkSettings.Networks "${networkName}"}}{{.IPAddress}}{{end}}`,
      containerName,
    ],
    { timeoutMs: 15_000 },
  );
  const ip = res.stdout.trim();
  if (!ip || !net.isIPv4(ip)) {
    throw new Error(`No IPv4 address found for ${containerName} on ${networkName}`);
  }
  return ip;
}

async function defaultExecDetached(
  containerName: string,
  argv: string[],
  env?: Record<string, string>,
): Promise<void> {
  assertOwnedName(containerName);
  const envFlags = env ? Object.keys(env).flatMap((key) => ['-e', key]) : [];
  await executeDocker(['exec', '-d', ...envFlags, containerName, ...argv], {
    timeoutMs: 15_000,
    env,
  });
}

async function defaultKillTtyd(containerName: string, ip: string, port: number): Promise<void> {
  assertOwnedName(containerName);
  try {
    await executeDocker(
      ['exec', containerName, PKILL_BIN, '-TERM', '-f', `^${TTYD_BIN} -i ${ip} -p ${port} `],
      { timeoutMs: 10_000 },
    );
  } catch (err) {
    // Exit code 1 from pkill means no matching process; container stopped/gone is also harmless.
    if (
      err instanceof ProcessError &&
      (err.exitCode === 1 || /No such container|is not running/i.test(err.stderr))
    ) {
      return;
    }
    throw err;
  }
}

const defaultDockerOps: DockerTerminalOps = {
  containerState,
  containerIp: defaultContainerIp,
  execDetached: defaultExecDetached,
  killTtyd: defaultKillTtyd,
};

let activeDockerOps: DockerTerminalOps = defaultDockerOps;
let testingSessionOptions: StartSessionOptions | null = null;
let isShuttingDown = false;
let nextPortCursor = BASE_TTYD_PORT;

const sessions = new Map<string, TerminalSession>();
const reservedPorts = new Map<number, EnvName>();

export function _setDockerOpsForTesting(ops: Partial<DockerTerminalOps> | null): void {
  activeDockerOps = ops ? { ...defaultDockerOps, ...ops } : defaultDockerOps;
}

export function _setSessionOptionsForTesting(opts: StartSessionOptions | null): void {
  testingSessionOptions = opts;
}

export function _resetSessionManagerForTesting(): void {
  isShuttingDown = false;
  nextPortCursor = BASE_TTYD_PORT;
  testingSessionOptions = null;
  for (const session of sessions.values()) {
    clearSessionTimers(session);
    closeAllSockets(session, 1001, 'Session reset');
  }
  sessions.clear();
  reservedPorts.clear();
  activeDockerOps = defaultDockerOps;
}

/**
 * Builds the fixed argv for starting ttyd via ttyd-wrapper inside net-dojo-sandbox (AC16).
 * The credential is passed via NET_DOJO_TTYD_CREDENTIAL in the environment, never in argv.
 */
export function buildTtydExecArgs(opts: {
  ip: string;
  port: number;
  node: string;
}): string[] {
  NodeName.parse(opts.node);
  if (!net.isIPv4(opts.ip)) {
    throw new Error(`Invalid container IPv4 address: ${opts.ip}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
    throw new Error(`Invalid ttyd port: ${opts.port}`);
  }
  return [
    TTYD_WRAPPER_BIN,
    opts.ip,
    String(opts.port),
    opts.node,
  ];
}

/**
 * Builds the fixed argv for starting ttyd directly inside net-dojo-dind with shell `sh`.
 * The credential is passed via NET_DOJO_TTYD_CREDENTIAL in the environment, never in argv.
 */
export function buildDindTtydExecArgs(opts: {
  ip: string;
  port: number;
}): string[] {
  if (!net.isIPv4(opts.ip)) {
    throw new Error(`Invalid container IPv4 address: ${opts.ip}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
    throw new Error(`Invalid ttyd port: ${opts.port}`);
  }
  return [
    '/bin/sh',
    '-c',
    `c="$${TTYD_CREDENTIAL_ENV}"; unset ${TTYD_CREDENTIAL_ENV}; exec ${TTYD_BIN} -i "$1" -p "$2" -c "$c" -W sh`,
    '_',
    opts.ip,
    String(opts.port),
  ];
}

/**
 * Builds the fixed argv for starting ttyd directly inside net-dojo-workstation with shell `bash`.
 * The credential is passed via NET_DOJO_TTYD_CREDENTIAL in the environment, never in argv.
 */
export function buildWorkstationTtydExecArgs(opts: {
  ip: string;
  port: number;
}): string[] {
  if (!net.isIPv4(opts.ip)) {
    throw new Error(`Invalid container IPv4 address: ${opts.ip}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
    throw new Error(`Invalid ttyd port: ${opts.port}`);
  }
  return [
    '/bin/sh',
    '-c',
    `c="$${TTYD_CREDENTIAL_ENV}"; unset ${TTYD_CREDENTIAL_ENV}; exec ${TTYD_BIN} -i "$1" -p "$2" -c "$c" -W bash`,
    '_',
    opts.ip,
    String(opts.port),
  ];
}

function allocatePort(): number {
  const used = new Set<number>(reservedPorts.keys());
  for (const s of sessions.values()) {
    used.add(s.port);
  }
  const range = MAX_TTYD_PORT - BASE_TTYD_PORT + 1;
  for (let i = 0; i < range; i++) {
    const candidate = BASE_TTYD_PORT + ((nextPortCursor - BASE_TTYD_PORT + i) % range);
    if (!used.has(candidate)) {
      nextPortCursor = BASE_TTYD_PORT + ((candidate - BASE_TTYD_PORT + 1) % range);
      return candidate;
    }
  }
  throw new TerminalBusyError('No available terminal ports');
}

async function defaultWaitForTtyd(ip: string, port: number): Promise<boolean> {
  const deadline = Date.now() + TTYD_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (isShuttingDown) return false;
    const connected = await new Promise<boolean>((resolve) => {
      const sock = net.createConnection({ host: ip, port });
      const timer = setTimeout(() => {
        sock.destroy();
        resolve(false);
      }, 300);
      sock.once('connect', () => {
        clearTimeout(timer);
        sock.destroy();
        resolve(true);
      });
      sock.once('error', () => {
        clearTimeout(timer);
        sock.destroy();
        resolve(false);
      });
    });
    if (connected) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

function sendWebSocketCloseFrame(socket: net.Socket, code: number, reason: string): void {
  if (socket.destroyed) return;
  const reasonBuf = Buffer.from(reason, 'utf8').subarray(0, 123);
  const payloadLen = 2 + reasonBuf.length;
  const frame = Buffer.alloc(2 + payloadLen);
  frame[0] = 0x88; // FIN=1, Opcode=8 (Close)
  frame[1] = payloadLen;
  frame.writeUInt16BE(code, 2);
  reasonBuf.copy(frame, 4);
  try {
    socket.end(frame);
  } catch {
    try {
      socket.destroy();
    } catch {
      // ignore
    }
  }
}

function closeAllSockets(session: TerminalSession, code: number, reason: string): void {
  for (const sock of [...session.activeSockets]) {
    sendWebSocketCloseFrame(sock, code, reason);
  }
  session.activeSockets.clear();
}

function clearSessionTimers(session: TerminalSession): void {
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = undefined;
  }
  if (session.hardTimer) {
    clearTimeout(session.hardTimer);
    session.hardTimer = undefined;
  }
}

function scheduleIdleTimer(session: TerminalSession): void {
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = undefined;
  }
  if (session.closed || session.activeSockets.size > 0) return;

  const timer = setTimeout(() => {
    void teardownSession(session, { killProcess: true, closeCode: 1000, closeReason: 'Idle timeout' });
  }, session.idleTimeoutMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  session.idleTimer = timer;
}

function scheduleHardTimer(session: TerminalSession): void {
  if (session.hardTimer) {
    clearTimeout(session.hardTimer);
  }
  const timer = setTimeout(() => {
    void teardownSession(session, { killProcess: true, closeCode: 1000, closeReason: 'Session expired' });
  }, session.hardTimeoutMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  session.hardTimer = timer;
}

async function teardownSession(
  session: TerminalSession,
  opts: { killProcess: boolean; closeCode: number; closeReason: string },
): Promise<void> {
  if (session.closed && !sessions.has(session.id)) return;
  session.closed = true;
  sessions.delete(session.id);
  clearSessionTimers(session);
  closeAllSockets(session, opts.closeCode, opts.closeReason);
  if (opts.killProcess) {
    try {
      await activeDockerOps.killTtyd(session.containerName, session.ip, session.port);
    } catch {
      reservedPorts.set(session.port, session.env);
    }
  }
}

export async function startSession(
  env: EnvName,
  node: string,
  options: StartSessionOptions = {},
): Promise<TerminalSession> {
  if (isShuttingDown) {
    throw new EnvNotReadyError('Server is shutting down');
  }

  if (env !== 'sandbox' && env !== 'dind' && env !== 'k8s') {
    throw new EnvNotReadyError(`Environment "${env}" is not ready for terminal sessions`);
  }

  NodeName.parse(node);

  const opts = { ...testingSessionOptions, ...options };
  const runtime = opts.runtime ?? getLabRuntime();
  const waitForTtyd = opts.waitForTtyd ?? defaultWaitForTtyd;
  const idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const hardTimeoutMs = opts.hardTimeoutMs ?? DEFAULT_HARD_TIMEOUT_MS;

  return withSandboxLock(async () => {
    // The exam owns the sandbox: a shell may open on any node of its 8 incidents.
    const examOwner = opts.examOwner ?? (() => getExamEngine().owner());
    const exam = examOwner();
    let containerName: string;
    let networkName: string;

    if (env === 'dind') {
      if (exam) {
        throw new EnvNotReadyError('Dind terminal is not available during an exam');
      }
      const activeLab = runtime.getActiveLab();
      if (!activeLab || activeLab.env !== 'dind') {
        throw new EnvNotReadyError('No active dind lab is running');
      }
      if (node !== 'dind') {
        throw new TerminalBadRequestError(
          `Node "${node}" is not a valid target for env "dind"`,
        );
      }
      const dindNames = runtime.getDindNames();
      containerName = dindNames.container;
      networkName = opts.networkName ?? dindNames.network;
    } else if (env === 'k8s') {
      if (exam) {
        throw new EnvNotReadyError('Kubernetes terminal is not available during an exam');
      }
      const activeLab = runtime.getActiveLab();
      if (!activeLab || activeLab.env !== 'k8s') {
        throw new EnvNotReadyError('No active k8s lab is running');
      }
      if (node !== 'workstation') {
        throw new TerminalBadRequestError(
          `Node "${node}" is not a valid target for env "k8s"`,
        );
      }
      const k8sConfig = runtime.getK8sConfig();
      containerName = k8sConfig.workstationContainer;
      networkName = opts.networkName ?? k8sConfig.networkName;
    } else {
      networkName = opts.networkName ?? SANDBOX_NETWORK;
      if (exam) {
        if (!exam.nodes.has(node)) {
          throw new TerminalBadRequestError(`Node "${node}" is not in the running exam`);
        }
      } else {
        const activeLab = runtime.getActiveLab();
        if (!activeLab || activeLab.env !== 'sandbox') {
          throw new EnvNotReadyError('No active sandbox lab is running');
        }

        if (!activeLab.topology || !activeLab.topology.nodes.includes(node)) {
          throw new TerminalBadRequestError(
            `Node "${node}" is not in the active lab topology`,
          );
        }
      }
      containerName = runtime.getContainerName() || SANDBOX_CONTAINER;
    }

    assertOwnedName(containerName);
    assertOwnedName(networkName);

    const state = await activeDockerOps.containerState(containerName);
    if (state !== 'running') {
      throw new EnvNotReadyError(
        env === 'dind'
          ? 'Dind container is not running'
          : env === 'k8s'
            ? 'Workstation container is not running'
            : 'Sandbox container is not running',
      );
    }

    if (sessions.size >= MAX_TERMINAL_SESSIONS) {
      throw new TerminalBusyError(
        `Maximum of ${MAX_TERMINAL_SESSIONS} concurrent terminal sessions reached`,
      );
    }

    const ip = await activeDockerOps.containerIp(containerName, networkName);
    const port = allocatePort();
    const id = crypto.randomBytes(6).toString('hex');
    const token = crypto.randomBytes(32).toString('hex');
    const credential = `netdojo:${crypto.randomBytes(16).toString('hex')}`;

    const argv =
      env === 'dind'
        ? buildDindTtydExecArgs({ ip, port })
        : env === 'k8s'
          ? buildWorkstationTtydExecArgs({ ip, port })
          : buildTtydExecArgs({ ip, port, node });

    await activeDockerOps.execDetached(containerName, argv, {
      [TTYD_CREDENTIAL_ENV]: credential,
    });

    const ready = await waitForTtyd(ip, port);
    if (!ready) {
      // A ttyd that may still listen keeps its port out of the pool.
      await activeDockerOps.killTtyd(containerName, ip, port).catch(() => void reservedPorts.set(port, env));
      throw new TerminalStartFailedError('ttyd did not start listening within timeout');
    }

    // The deadline may pass while ttyd starts; the expiry closes terminals before this shell is
    // registered, so re-check and do not leave a shell open after the exam ended.
    if (exam && !examOwner()) {
      // A ttyd that may still listen keeps its port out of the pool.
      await activeDockerOps.killTtyd(containerName, ip, port).catch(() => void reservedPorts.set(port, env));
      throw new EnvNotReadyError('The exam ended while the terminal was starting');
    }

    const now = Date.now();
    const session: TerminalSession = {
      id,
      env,
      node,
      containerName,
      networkName,
      token,
      credential,
      ip,
      port,
      createdAt: new Date(now).toISOString(),
      lastActivityAt: now,
      activeSockets: new Set(),
      idleTimeoutMs,
      hardTimeoutMs,
      lastRunningCheckAt: now,
      lastRunningStatus: 'running',
    };

    sessions.set(id, session);
    scheduleIdleTimer(session);
    scheduleHardTimer(session);
    return session;
  });
}

/** Idempotent: a session already closed (by Start, Reset or the exam) counts as stopped. */
export async function stopSession(id: string): Promise<void> {
  const session = sessions.get(id);
  if (!session || session.closed) return;
  await teardownSession(session, {
    killProcess: true,
    closeCode: 1000,
    closeReason: 'Session closed',
  });
}

export function getSession(id: string): TerminalSession | undefined {
  const session = sessions.get(id);
  if (!session || session.closed) return undefined;
  return session;
}

export function listSessions(): TerminalSessionListItem[] {
  const result: TerminalSessionListItem[] = [];
  for (const session of sessions.values()) {
    if (session.closed) continue;
    result.push({
      id: session.id,
      env: session.env,
      node: session.node,
      createdAt: session.createdAt,
    });
  }
  return result;
}

export function touchSession(session: TerminalSession): void {
  session.lastActivityAt = Date.now();
}

export function addSessionSocket(session: TerminalSession, socket: net.Socket): boolean {
  if (session.closed || session.activeSockets.size >= MAX_SOCKETS_PER_SESSION) {
    return false;
  }
  session.activeSockets.add(socket);
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = undefined;
  }
  socket.once('close', () => {
    removeSessionSocket(session, socket);
  });
  return true;
}

export function removeSessionSocket(session: TerminalSession, socket: net.Socket): void {
  session.activeSockets.delete(socket);
  if (!session.closed && session.activeSockets.size === 0) {
    scheduleIdleTimer(session);
  }
}

export async function checkSessionContainerRunning(
  session: TerminalSession,
): Promise<'running' | 'stopped' | 'unknown'> {
  const now = Date.now();
  if (
    session.lastRunningStatus === 'running' &&
    session.lastRunningCheckAt !== undefined &&
    now - session.lastRunningCheckAt < RUNNING_CACHE_TTL_MS
  ) {
    return 'running';
  }

  let state: ContainerState;
  try {
    state = await activeDockerOps.containerState(session.containerName);
  } catch {
    return 'unknown';
  }

  if (state === 'running') {
    session.lastRunningStatus = 'running';
    session.lastRunningCheckAt = Date.now();
    return 'running';
  }

  session.lastRunningStatus = 'stopped';
  await teardownSession(session, {
    killProcess: false,
    closeCode: 1001,
    closeReason: 'Sandbox container stopped',
  });
  return 'stopped';
}

export async function resolveSessionFreshIp(session: TerminalSession): Promise<string> {
  const ip = await activeDockerOps.containerIp(session.containerName, session.networkName);
  session.ip = ip;
  return ip;
}

export async function markSessionDeadAndScheduleTeardown(
  session: TerminalSession,
): Promise<void> {
  await checkSessionContainerRunning(session);
}

function resetReasonForEnv(env: EnvName): string {
  if (env === 'dind') return 'Dind environment reset';
  if (env === 'k8s') return 'Kubernetes environment reset';
  return 'Sandbox environment reset';
}

async function closeSessionsWhere(
  predicate: (session: TerminalSession) => boolean,
  opts: { killProcesses?: boolean } = {},
): Promise<void> {
  const toClose = [...sessions.values()].filter(predicate);
  await Promise.all(
    toClose.map((session) =>
      teardownSession(session, {
        killProcess: opts.killProcesses ?? true,
        closeCode: 1001,
        closeReason: resetReasonForEnv(session.env),
      }),
    ),
  );
}

/**
 * Closes every terminal session immediately (called on server shutdown or when ownership changes,
 * e.g. starting an exam or switching environments). Must not acquire the sandbox lock because
 * callers already hold it.
 */
export async function closeAllSessions(opts: { killProcesses?: boolean } = {}): Promise<void> {
  await closeSessionsWhere(() => true, opts);
  reservedPorts.clear();
}

export function clearReservedPortsForEnv(env: EnvName): void {
  for (const [port, ownerEnv] of reservedPorts.entries()) {
    if (ownerEnv === env) {
      reservedPorts.delete(port);
    }
  }
}

/**
 * Closes only sandbox terminal sessions immediately (called before Delete removes the sandbox container).
 * Must not acquire the sandbox lock because callers already hold it.
 * Call `clearReservedPortsForEnv('sandbox')` only after the container delete succeeds.
 */
export async function closeSandboxSessions(opts: { killProcesses?: boolean } = {}): Promise<void> {
  await closeSessionsWhere((s) => s.env === 'sandbox', opts);
}

/**
 * Closes only dind terminal sessions immediately (called before Delete removes the dind container).
 * Must not acquire the sandbox lock because callers already hold it.
 * Call `clearReservedPortsForEnv('dind')` only after the container delete succeeds.
 */
export async function closeDindSessions(opts: { killProcesses?: boolean } = {}): Promise<void> {
  await closeSessionsWhere((s) => s.env === 'dind', opts);
}

/**
 * Closes only k8s workstation terminal sessions immediately (called before Delete removes the cluster).
 * Must not acquire the sandbox lock because callers already hold it.
 * Call `clearReservedPortsForEnv('k8s')` only after the container delete succeeds.
 */
export async function closeK8sSessions(opts: { killProcesses?: boolean } = {}): Promise<void> {
  await closeSessionsWhere((s) => s.env === 'k8s', opts);
}

export async function shutdownTerminal(): Promise<void> {
  isShuttingDown = true;
  await closeAllSessions({ killProcesses: true });
}
