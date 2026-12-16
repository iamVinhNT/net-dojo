import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import * as net from 'node:net';
import { EventEmitter } from 'node:events';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TERMINAL_ERROR_CODES } from '@net-dojo/shared';
import { buildServer, GUARD_ERROR_CODES } from '../src/server/index.js';
import { LabRuntime, clearSandboxLock } from '../src/labs/runtime/index.js';
import type { LoadedLab } from '../src/labs/loader/index.js';
import { ProgressStore } from '../src/progress/index.js';
import { handleUpgradeRequest, startSession, shutdownTerminal } from '../src/terminal/index.js';
import {
  _resetSessionManagerForTesting,
  _setDockerOpsForTesting,
} from '../src/terminal/session-manager.js';

interface RawHttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  json?: { error?: { code?: string; message?: string } };
}

function parseRawHttpResponse(raw: string): RawHttpResponse {
  const parts = raw.split('\r\n\r\n');
  const headerPart = parts[0] || '';
  const body = parts.slice(1).join('\r\n\r\n');
  const lines = headerPart.split('\r\n');
  const statusMatch = (lines[0] || '').match(/^HTTP\/1\.[01]\s+(\d{3})/);
  const statusCode = statusMatch ? parseInt(statusMatch[1]!, 10) : 0;

  const headers: Record<string, string> = {};
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx > 0) {
      headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
  }

  let json: { error?: { code?: string; message?: string } } | undefined;
  try {
    json = JSON.parse(body);
  } catch {
    // ignore
  }
  return { statusCode, headers, body, json };
}

class FakeDuplexSocket extends EventEmitter {
  writtenData = '';
  destroyed = false;
  write(chunk: unknown): boolean {
    this.writtenData += String(chunk);
    return true;
  }
  end(chunk?: unknown): this {
    if (chunk !== undefined) this.write(chunk);
    return this;
  }
  destroy(): this {
    this.destroyed = true;
    return this;
  }
}

function makeLab(): LoadedLab {
  return {
    id: 'fixture-gateway',
    title: 'Fixture Gateway',
    module: 1,
    competencies: ['net.1.routing'],
    kind: 'guided',
    level: 1,
    minutes: 10,
    env: 'sandbox',
    learner: { sysAdmin: false },
    objectives: ['Test'],
    topology: {
      nodes: ['client'],
      links: [],
      addresses: {},
      routes: {},
    },
    setup: { steps: [] },
    checks: [{ id: 'c1', description: 'check', type: 'exec-output', node: 'client', argv: ['true'], weight: 1, timeoutMs: 5000, retryMs: 250, equals: '' }],
    hints: [],
    dir: '/tmp/fixture',
    lesson: '# Lesson',
    solution: { explanation: 'Done', steps: [] },
  };
}

describe('Terminal Upgrade Handler', () => {
  const port = 4100;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-ws-handler-test-'));
    clearSandboxLock();
    _resetSessionManagerForTesting();
  });

  afterEach(async () => {
    await shutdownTerminal();
    clearSandboxLock();
    _resetSessionManagerForTesting();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects invalid Host header with 403 FORBIDDEN_HOST', async () => {
    const socket = new FakeDuplexSocket();
    const req = {
      url: '/api/terminal/sessions/1234567890ab/ws?token=abcd',
      headers: { host: 'attacker.evil.com' },
    } as unknown as http.IncomingMessage;

    await handleUpgradeRequest(req, socket as unknown as net.Socket, Buffer.alloc(0), port);
    const res = parseRawHttpResponse(socket.writtenData);
    expect(res.statusCode).toBe(403);
    expect(res.json?.error?.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_HOST);
  });

  it('rejects cross-site Sec-Fetch-Site and foreign Origin with 403', async () => {
    const sock1 = new FakeDuplexSocket();
    await handleUpgradeRequest(
      {
        url: '/api/terminal/sessions/1234567890ab/ws?token=abcd',
        headers: { host: '127.0.0.1:4100', 'sec-fetch-site': 'cross-site' },
      } as unknown as http.IncomingMessage,
      sock1 as unknown as net.Socket,
      Buffer.alloc(0),
      port,
    );
    expect(parseRawHttpResponse(sock1.writtenData).statusCode).toBe(403);
    expect(parseRawHttpResponse(sock1.writtenData).json?.error?.code).toBe(
      GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE,
    );

    const sock2 = new FakeDuplexSocket();
    await handleUpgradeRequest(
      {
        url: '/api/terminal/sessions/1234567890ab/ws?token=abcd',
        headers: { host: '127.0.0.1:4100', origin: 'https://evil.example' },
      } as unknown as http.IncomingMessage,
      sock2 as unknown as net.Socket,
      Buffer.alloc(0),
      port,
    );
    expect(parseRawHttpResponse(sock2.writtenData).statusCode).toBe(403);
    expect(parseRawHttpResponse(sock2.writtenData).json?.error?.code).toBe(
      GUARD_ERROR_CODES.FORBIDDEN_ORIGIN,
    );
  });

  it('rejects unknown session or wrong token with 403 TERMINAL_TOKEN_INVALID', async () => {
    const socket = new FakeDuplexSocket();
    await handleUpgradeRequest(
      {
        url: '/api/terminal/sessions/1234567890ab/ws?token=deadbeef',
        headers: { host: '127.0.0.1:4100', origin: 'http://127.0.0.1:5273' },
      } as unknown as http.IncomingMessage,
      socket as unknown as net.Socket,
      Buffer.alloc(0),
      port,
    );
    const res = parseRawHttpResponse(socket.writtenData);
    expect(res.statusCode).toBe(403);
    expect(res.json?.error?.code).toBe(TERMINAL_ERROR_CODES.TERMINAL_TOKEN_INVALID);
  });

  it('rejects missing Sec-WebSocket-Key with 400 and 5th socket with 403 TERMINAL_BUSY', async () => {
    const lab = makeLab();
    const runtime = new LabRuntime({
      getLabs: () => [lab],
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
    });
    await runtime.startLab(lab.id);

    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.18.0.5',
      execDetached: async () => {},
      killTtyd: async () => {},
    });

    const session = await startSession('sandbox', 'client', {
      runtime,
      waitForTtyd: async () => true,
    });

    const badKeySock = new FakeDuplexSocket();
    await handleUpgradeRequest(
      {
        url: `/api/terminal/sessions/${session.id}/ws?token=${session.token}`,
        headers: { host: '127.0.0.1:4100', origin: 'http://127.0.0.1:5273' },
      } as unknown as http.IncomingMessage,
      badKeySock as unknown as net.Socket,
      Buffer.alloc(0),
      port,
    );
    expect(parseRawHttpResponse(badKeySock.writtenData).statusCode).toBe(400);

    // Fill 4 active sockets
    for (let i = 0; i < 4; i++) {
      session.activeSockets.add(new FakeDuplexSocket() as unknown as net.Socket);
    }

    const fifthSock = new FakeDuplexSocket();
    await handleUpgradeRequest(
      {
        url: `/api/terminal/sessions/${session.id}/ws?token=${session.token}`,
        headers: {
          host: '127.0.0.1:4100',
          origin: 'http://127.0.0.1:5273',
          'sec-websocket-key': Buffer.alloc(16, 0x41).toString('base64'),
        },
      } as unknown as http.IncomingMessage,
      fifthSock as unknown as net.Socket,
      Buffer.alloc(0),
      port,
    );
    const fifthRes = parseRawHttpResponse(fifthSock.writtenData);
    expect(fifthRes.statusCode).toBe(403);
    expect(fifthRes.json?.error?.code).toBe(TERMINAL_ERROR_CODES.TERMINAL_BUSY);
  });

  it('B1: forged WebSocket upgrade with immediate resetAndDestroy does not crash server', async () => {
    const server = buildServer({ port: 0, logger: false });
    await server.listen({ host: '127.0.0.1', port: 0 });
    const addr = server.server.address() as net.AddressInfo;

    try {
      await new Promise<void>((resolve, reject) => {
        const key = Buffer.alloc(16, 0x41).toString('base64');
        const sock = net.createConnection({ host: '127.0.0.1', port: addr.port }, () => {
          sock.write(
            `GET /api/terminal/sessions/aabbccddeeff/ws?token=x HTTP/1.1\r\n` +
              `Host: 127.0.0.1:${addr.port}\r\n` +
              `Origin: http://evil.example\r\n` +
              `Upgrade: websocket\r\n` +
              `Connection: Upgrade\r\n` +
              `Sec-WebSocket-Key: ${key}\r\n` +
              `Sec-WebSocket-Version: 13\r\n\r\n`,
          );
          sock.resetAndDestroy();
          setTimeout(resolve, 50);
        });
        sock.on('error', reject);
      });

      const healthRes = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
      expect(healthRes.status).toBe(200);
    } finally {
      await server.close();
    }
  });

  it('F8: refuses unsupported Sec-WebSocket-Version with 400 BAD_REQUEST', async () => {
    const lab = makeLab();
    const runtime = new LabRuntime({
      getLabs: () => [lab],
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      sandbox: { containerName: 'net-dojo-sandbox', startSandbox: async () => {} },
    });
    await runtime.startLab(lab.id);

    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.18.0.5',
      execDetached: async () => {},
      killTtyd: async () => {},
    });

    const session = await startSession('sandbox', 'client', {
      runtime,
      waitForTtyd: async () => true,
    });

    const badVerSock = new FakeDuplexSocket();
    await handleUpgradeRequest(
      {
        url: `/api/terminal/sessions/${session.id}/ws?token=${session.token}`,
        headers: {
          host: '127.0.0.1:4100',
          origin: 'http://127.0.0.1:5273',
          'sec-websocket-key': Buffer.alloc(16, 0x41).toString('base64'),
          'sec-websocket-version': '8',
        },
      } as unknown as http.IncomingMessage,
      badVerSock as unknown as net.Socket,
      Buffer.alloc(0),
      port,
    );
    expect(parseRawHttpResponse(badVerSock.writtenData).statusCode).toBe(400);
  });
});
