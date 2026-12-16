import http from 'node:http';
import * as net from 'node:net';
import crypto from 'node:crypto';
import { TERMINAL_ERROR_CODES } from '@net-dojo/shared';
import { createApiError } from '../server/errors.js';
import { verifyUpgradeGuards, resolveAllowDevOrigins } from '../server/guards.js';
import {
  getSession,
  addSessionSocket,
  removeSessionSocket,
  touchSession,
  checkSessionContainerRunning,
  resolveSessionFreshIp,
  markSessionDeadAndScheduleTeardown,
  type TerminalSession,
} from './session-manager.js';
import { createFirstFrameTransformer } from './first-frame.js';

function writeUpgradeErrorResponse(
  socket: net.Socket,
  statusCode: number,
  code: string,
  message: string,
): void {
  const body = JSON.stringify(createApiError(code, message));
  const reason = http.STATUS_CODES[statusCode] ?? 'Error';
  const response =
    `HTTP/1.1 ${statusCode} ${reason}\r\n` +
    'Content-Type: application/json\r\n' +
    'X-Content-Type-Options: nosniff\r\n' +
    'Cache-Control: no-store\r\n' +
    `Content-Length: ${Buffer.byteLength(body)}\r\n` +
    'Connection: close\r\n\r\n' +
    body;
  try {
    socket.write(response);
  } catch {
    // ignore
  }
  try {
    socket.end();
  } catch {
    try {
      socket.destroy();
    } catch {
      // ignore
    }
  }
}

function timingSafeTokenCompare(given: string, expected: string): boolean {
  const givenBuf = Buffer.from(given, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (givenBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(givenBuf, expectedBuf);
}

/** Options for the raw upgrade handler. */
export interface TerminalUpgradeOptions {
  /** Accept the Vite dev origins (decided once by the server, see resolveAllowDevOrigins). */
  allowDevOrigins?: boolean;
  /** Time from the connect attempt until a complete 101 head from ttyd (default 10 s). */
  handshakeTimeoutMs?: number;
  /** Time allowed for the TCP connect to the container (default 5 s). */
  connectTimeoutMs?: number;
}

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
const MAX_PRE_HANDSHAKE_BUFFER_BYTES = 64 * 1024; // 64 KiB
const MAX_UPSTREAM_HEAD_BYTES = 16 * 1024;
const HEADER_TERMINATOR = Buffer.from('\r\n\r\n', 'latin1');
const SWITCHING_STATUS_REGEX = /^HTTP\/1\.1 101(?: [^\r\n]*)?\r\n/;

export async function handleUpgradeRequest(
  req: http.IncomingMessage,
  socket: net.Socket,
  head: Buffer,
  port: number,
  options: TerminalUpgradeOptions = {},
): Promise<void> {
  const allowDevOrigins = options.allowDevOrigins ?? resolveAllowDevOrigins();
  const rawUrl = req.url || '';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    writeUpgradeErrorResponse(
      socket,
      400,
      'BAD_REQUEST',
      'Bad request: invalid URL',
    );
    return;
  }

  const tokenParam = parsedUrl.searchParams.get('token') ?? undefined;

  // 1. Verify Upgrade Guards (Host, Sec-Fetch-Site, Origin)
  const hostHeader = req.headers.host;
  const originHeader =
    typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const secFetchSiteHeader =
    typeof req.headers['sec-fetch-site'] === 'string'
      ? req.headers['sec-fetch-site']
      : undefined;

  const guardResult = verifyUpgradeGuards({
    hostHeader,
    originHeader,
    secFetchSiteHeader,
    port,
    allowDevOrigins,
    hasToken: Boolean(tokenParam && tokenParam.length > 0),
  });

  if (!guardResult.ok) {
    writeUpgradeErrorResponse(
      socket,
      guardResult.statusCode,
      guardResult.code,
      guardResult.message,
    );
    return;
  }

  // 2. Route path pattern: /api/terminal/sessions/:id/ws
  const pathMatch = parsedUrl.pathname.match(
    /^\/api\/terminal\/sessions\/([0-9a-f]{12,64})\/ws$/,
  );
  if (!pathMatch) {
    writeUpgradeErrorResponse(socket, 404, 'NOT_FOUND', 'Route not found');
    return;
  }

  const sessionId = pathMatch[1]!;

  // 3. Token required
  if (!tokenParam || tokenParam.length === 0) {
    writeUpgradeErrorResponse(
      socket,
      403,
      TERMINAL_ERROR_CODES.TERMINAL_TOKEN_INVALID,
      'Forbidden: missing terminal session token',
    );
    return;
  }

  // 4. Session lookup and constant-time token comparison, before any docker call
  const session = getSession(sessionId);
  if (!session || !timingSafeTokenCompare(tokenParam, session.token)) {
    writeUpgradeErrorResponse(
      socket,
      403,
      TERMINAL_ERROR_CODES.TERMINAL_TOKEN_INVALID,
      'Forbidden: invalid terminal session token',
    );
    return;
  }

  // 5. Container liveness check ("running" cached <= 5 s)
  const state = await checkSessionContainerRunning(session);
  if (state === 'stopped') {
    writeUpgradeErrorResponse(
      socket,
      404,
      TERMINAL_ERROR_CODES.TERMINAL_NOT_FOUND,
      'Terminal session container is not running',
    );
    return;
  }
  if (state === 'unknown') {
    writeUpgradeErrorResponse(
      socket,
      503,
      'SERVICE_UNAVAILABLE',
      'Docker did not answer about the terminal container; try again',
    );
    return;
  }

  if (socket.destroyed || session.closed) {
    removeSessionSocket(session, socket);
    safeDestroy(socket);
    return;
  }

  // 6. Concurrency cap check (<= 4 concurrent sockets per session)
  const added = addSessionSocket(session, socket);
  if (!added) {
    writeUpgradeErrorResponse(
      socket,
      403,
      TERMINAL_ERROR_CODES.TERMINAL_BUSY,
      'Terminal busy: maximum concurrent connections reached',
    );
    return;
  }

  // 6b. Validate Sec-WebSocket-Key and Sec-WebSocket-Version headers
  const secWebSocketKey = req.headers['sec-websocket-key'];
  if (
    typeof secWebSocketKey !== 'string' ||
    !/^[A-Za-z0-9+/]{22}==$/.test(secWebSocketKey)
  ) {
    removeSessionSocket(session, socket);
    writeUpgradeErrorResponse(
      socket,
      400,
      'BAD_REQUEST',
      'Bad request: invalid Sec-WebSocket-Key header',
    );
    return;
  }

  const secWebSocketVersion = req.headers['sec-websocket-version'];
  if (secWebSocketVersion !== undefined && secWebSocketVersion !== '13') {
    removeSessionSocket(session, socket);
    writeUpgradeErrorResponse(
      socket,
      400,
      'BAD_REQUEST',
      'Bad request: unsupported Sec-WebSocket-Version',
    );
    return;
  }

  // 6c. Re-resolve fresh container IP
  let targetIp: string;
  try {
    targetIp = await resolveSessionFreshIp(session);
  } catch {
    removeSessionSocket(session, socket);
    void markSessionDeadAndScheduleTeardown(session);
    writeUpgradeErrorResponse(
      socket,
      503,
      'SERVICE_UNAVAILABLE',
      'Failed to resolve container IP address',
    );
    return;
  }

  if (socket.destroyed || session.closed) {
    removeSessionSocket(session, socket);
    safeDestroy(socket);
    return;
  }

  // 7. Proxy connection to container ttyd
  connectAndPipeToContainer(req, socket, head, session, targetIp, secWebSocketKey, {
    handshakeTimeoutMs: options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS,
    connectTimeoutMs: options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
  });
}

function safeDestroy(socket: net.Socket): void {
  try {
    socket.destroy();
  } catch {
    // ignore
  }
}

function safeEnd(socket: net.Socket): void {
  try {
    socket.end();
  } catch {
    safeDestroy(socket);
  }
}

/** Writes with back-pressure: pause the source until the destination drains. */
function writeWithBackPressure(
  dest: net.Socket,
  source: net.Socket,
  buf: Buffer,
): void {
  const canWrite = dest.write(buf);
  if (!canWrite && typeof source.pause === 'function') {
    source.pause();
    dest.once('drain', () => {
      if (typeof source.resume === 'function') {
        source.resume();
      }
    });
  }
}

function connectAndPipeToContainer(
  req: http.IncomingMessage,
  clientSocket: net.Socket,
  head: Buffer,
  session: TerminalSession,
  targetIp: string,
  secWebSocketKey: string,
  timeouts: { handshakeTimeoutMs: number; connectTimeoutMs: number },
): void {
  let handshakeDone = false;
  let closedByUs = false;
  let deadReported = false;
  let answeredClient = false;
  let clientFirstFrameTransformed = false;
  let bufferedRewrittenFrame: Buffer | null = null;
  let bufferedRemainder: Buffer | null = null;
  const preHandshakeChunks: Buffer[] = [];
  let totalPreHandshakeBytes = 0;
  let upstreamHead = Buffer.alloc(0);

  const containerSocket = net.createConnection(
    { host: targetIp, port: session.port },
    () => {
      clearTimeout(connectTimer);
      const basicAuth = Buffer.from(session.credential).toString('base64');

      const upgradeReq =
        `GET /ws HTTP/1.1\r\n` +
        `Host: ${targetIp}:${session.port}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${secWebSocketKey}\r\n` +
        `Sec-WebSocket-Version: 13\r\n` +
        `Sec-WebSocket-Protocol: tty\r\n` +
        `Authorization: Basic ${basicAuth}\r\n\r\n`;

      containerSocket.write(upgradeReq);
    },
  );

  function abortBoth(): void {
    closedByUs = true;
    clearTimeout(connectTimer);
    clearTimeout(handshakeTimer);
    firstFrameTransformer.dispose();
    bufferedRewrittenFrame = null;
    bufferedRemainder = null;
    preHandshakeChunks.length = 0;
    safeDestroy(clientSocket);
    safeDestroy(containerSocket);
  }

  function reportPossiblyDead(): void {
    if (deadReported || closedByUs || handshakeDone) return;
    deadReported = true;
    void markSessionDeadAndScheduleTeardown(session);
  }

  const connectTimer = setTimeout(abortBoth, timeouts.connectTimeoutMs);
  const handshakeTimer = setTimeout(abortBoth, timeouts.handshakeTimeoutMs);
  connectTimer.unref();
  handshakeTimer.unref();

  const firstFrameTransformer = createFirstFrameTransformer(
    session.credential,
    {
      onSuccess: (rewrittenFrame, remainder) => {
        clientFirstFrameTransformed = true;
        if (handshakeDone) {
          containerSocket.write(rewrittenFrame);
          if (remainder.length > 0) {
            containerSocket.write(remainder);
          }
        } else {
          bufferedRewrittenFrame = rewrittenFrame;
          if (remainder.length > 0) {
            bufferedRemainder = remainder;
          }
        }
      },
      onError: (reason) => {
        closedByUs = true;
        if (handshakeDone) {
          const reasonBuf = Buffer.from(reason, 'utf8').subarray(0, 123);
          const payloadLen = 2 + reasonBuf.length;
          const closeFrame = Buffer.alloc(2 + payloadLen);
          closeFrame[0] = 0x88;
          closeFrame[1] = payloadLen;
          closeFrame.writeUInt16BE(1008, 2);
          reasonBuf.copy(closeFrame, 4);
          try {
            clientSocket.end(closeFrame);
          } catch {
            safeDestroy(clientSocket);
          }
        } else {
          safeDestroy(clientSocket);
        }
        safeDestroy(containerSocket);
      },
    },
  );

  function handleClientChunk(chunk: Buffer): void {
    touchSession(session);
    if (!handshakeDone) {
      totalPreHandshakeBytes += chunk.length;
      if (totalPreHandshakeBytes > MAX_PRE_HANDSHAKE_BUFFER_BYTES) {
        abortBoth();
        return;
      }
      if (!clientFirstFrameTransformed) {
        firstFrameTransformer.feed(chunk);
      } else {
        preHandshakeChunks.push(chunk);
      }
      return;
    }

    if (!clientFirstFrameTransformed) {
      firstFrameTransformer.feed(chunk);
    } else {
      writeWithBackPressure(containerSocket, clientSocket, chunk);
    }
  }

  if (head && head.length > 0) {
    handleClientChunk(head);
  }

  clientSocket.on('data', (chunk) => {
    handleClientChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });

  function onUpstreamHeadChunk(buf: Buffer): void {
    upstreamHead = Buffer.concat([upstreamHead, buf]);
    const end = upstreamHead.indexOf(HEADER_TERMINATOR);
    if (end === -1) {
      if (upstreamHead.length > MAX_UPSTREAM_HEAD_BYTES) {
        abortBoth();
      }
      return;
    }
    const headBytes = upstreamHead.subarray(0, end + HEADER_TERMINATOR.length);
    const rest = upstreamHead.subarray(end + HEADER_TERMINATOR.length);
    upstreamHead = Buffer.alloc(0);

    if (!SWITCHING_STATUS_REGEX.test(headBytes.toString('latin1'))) {
      closedByUs = true;
      clearTimeout(handshakeTimer);
      firstFrameTransformer.dispose();
      bufferedRewrittenFrame = null;
      bufferedRemainder = null;
      preHandshakeChunks.length = 0;
      answeredClient = true;
      safeDestroy(containerSocket);
      writeUpgradeErrorResponse(
        clientSocket,
        502,
        'BAD_GATEWAY',
        'Terminal container refused the connection',
      );
      setTimeout(() => safeDestroy(clientSocket), 1_000).unref();
      return;
    }

    handshakeDone = true;
    clearTimeout(handshakeTimer);
    clientSocket.write(headBytes);
    if (rest.length > 0) {
      clientSocket.write(rest);
    }

    if (bufferedRewrittenFrame) {
      containerSocket.write(bufferedRewrittenFrame);
      bufferedRewrittenFrame = null;
    }
    if (bufferedRemainder && bufferedRemainder.length > 0) {
      containerSocket.write(bufferedRemainder);
      bufferedRemainder = null;
    }
    for (const c of preHandshakeChunks) {
      containerSocket.write(c);
    }
    preHandshakeChunks.length = 0;
  }

  containerSocket.on('data', (chunk) => {
    touchSession(session);
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (!handshakeDone) {
      onUpstreamHeadChunk(buf);
      return;
    }
    writeWithBackPressure(clientSocket, containerSocket, buf);
  });

  clientSocket.on('end', () => {
    closedByUs = true;
    if (!handshakeDone) {
      abortBoth();
      return;
    }
    safeEnd(containerSocket);
    safeEnd(clientSocket);
  });
  containerSocket.on('end', () => {
    if (!handshakeDone) {
      safeDestroy(containerSocket);
      return;
    }
    safeEnd(clientSocket);
    safeEnd(containerSocket);
  });

  clientSocket.on('close', () => {
    closedByUs = true;
    clearTimeout(connectTimer);
    clearTimeout(handshakeTimer);
    firstFrameTransformer.dispose();
    safeDestroy(containerSocket);
  });
  clientSocket.on('error', () => {
    closedByUs = true;
    firstFrameTransformer.dispose();
    safeDestroy(containerSocket);
  });

  containerSocket.on('close', () => {
    clearTimeout(connectTimer);
    clearTimeout(handshakeTimer);
    firstFrameTransformer.dispose();
    reportPossiblyDead();
    if (!answeredClient) safeDestroy(clientSocket);
  });
  containerSocket.on('error', (err: NodeJS.ErrnoException) => {
    firstFrameTransformer.dispose();
    if (err.code === 'ECONNREFUSED') {
      reportPossiblyDead();
    }
    safeDestroy(clientSocket);
  });
}

const ATTACHED_SERVERS = new WeakSet<http.Server>();

export function attachTerminalUpgradeHandler(
  server: http.Server,
  options?: TerminalUpgradeOptions & { port?: number },
): void {
  if (ATTACHED_SERVERS.has(server)) {
    return;
  }
  ATTACHED_SERVERS.add(server);

  const upgradeOptions: TerminalUpgradeOptions = {
    allowDevOrigins: options?.allowDevOrigins ?? resolveAllowDevOrigins(),
    handshakeTimeoutMs: options?.handshakeTimeoutMs,
    connectTimeoutMs: options?.connectTimeoutMs,
  };

  server.on('upgrade', (req, socket, head) => {
    const netSocket = socket as net.Socket;
    netSocket.on('error', () => {
      safeDestroy(netSocket);
    });
    const address = server.address();
    const port =
      options?.port ??
      (typeof address === 'object' && address !== null ? address.port : 4100);
    handleUpgradeRequest(req, netSocket, head, port, upgradeOptions).catch(() => {
      safeDestroy(netSocket);
    });
  });
}
