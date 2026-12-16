import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TERMINAL_ERROR_CODES } from '@net-dojo/shared';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

const root = path.resolve(import.meta.dirname, '../..');
const mainJs = path.join(root, 'apps/api/dist/main.js');
const fixturesLabsDir = path.join(root, 'apps/api/test/fixtures/labs');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(p));
    });
  });
}

function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g, '');
}

async function rawUpgrade(
  port: number,
  urlPath: string,
  headers: Record<string, string>,
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: urlPath,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': Buffer.alloc(16, 0x41).toString('base64'),
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Protocol': 'tty',
        ...headers,
      },
    });
    req.on('response', (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body }));
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve({ statusCode: 101, body: '' });
    });
    req.on('error', reject);
    req.end();
  });
}

class TerminalWsClient {
  readonly ws: WebSocket;
  private output = '';
  private closedPromise: Promise<{ code: number; reason: string }>;

  constructor(url: string) {
    this.ws = new WebSocket(url, ['tty']);
    this.ws.binaryType = 'arraybuffer';
    this.ws.addEventListener('message', (ev) => {
      let text = '';
      if (typeof ev.data === 'string') {
        text = ev.data;
      } else if (ev.data instanceof ArrayBuffer) {
        text = Buffer.from(ev.data).toString('utf8');
      }
      if (text.startsWith('0')) {
        this.output += text.slice(1);
      }
    });
    this.closedPromise = new Promise((resolve) => {
      this.ws.addEventListener('close', (ev) => {
        resolve({ code: ev.code, reason: ev.reason });
      });
    });
  }

  async open(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS open timeout')), 10_000);
      this.ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          this.ws.send(JSON.stringify({ columns: 80, rows: 24 }));
          resolve();
        },
        { once: true },
      );
      this.ws.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('WS error before open'));
        },
        { once: true },
      );
    });
  }

  sendInput(cmd: string): void {
    this.ws.send(`0${cmd}`);
  }

  async waitForOutput(substr: string, timeoutMs = 10_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const clean = stripAnsi(this.output);
      if (clean.includes(substr)) return clean;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for "${substr}" in output:\n${stripAnsi(this.output)}`);
  }

  async waitForOutputMatch(regex: RegExp, timeoutMs = 10_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const clean = stripAnsi(this.output);
      if (regex.test(clean)) return clean;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for ${regex} in output:\n${stripAnsi(this.output)}`);
  }

  waitForClose(timeoutMs = 10_000): Promise<{ code: number; reason: string }> {
    return Promise.race([
      this.closedPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs),
      ),
    ]);
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

describe.skipIf(skipDocker)('terminal integration (A1-A4, A6)', () => {
  let api: ChildProcess;
  let port: number;
  let tmpDataDir: string;
  let baseUrl: string;
  let testContainer: string;
  let testNetwork: string;

  beforeAll(async () => {
    if (!fs.existsSync(mainJs)) {
      throw new Error(`${mainJs} is missing: run npm run build first`);
    }
    const imgTag = sandboxImage();
    const hex = randomBytes(3).toString('hex');
    testContainer = `net-dojo-test-term-${hex}`;
    testNetwork = `net-dojo-test-termnet-${hex}`;
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-term-int-'));
    fs.writeFileSync(path.join(tmpDataDir, 'sandbox-image.tag'), `${imgTag}\n`);

    port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    api = spawn(process.execPath, [mainJs], {
      env: {
        ...process.env,
        NET_DOJO_API_PORT: String(port),
        NET_DOJO_DATA_DIR: tmpDataDir,
        NET_DOJO_LABS_DIR: fixturesLabsDir,
        NET_DOJO_SANDBOX_CONTAINER: testContainer,
        NET_DOJO_SANDBOX_NETWORK: testNetwork,
        NODE_ENV: 'test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('API did not start within 15 s')), 15_000);
      api.stdout?.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('listening on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      api.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`API exited early with code ${code}`));
      });
    });
  }, 30_000);

  afterAll(async () => {
    await fetch(`${baseUrl}/api/env/sandbox`, { method: 'DELETE' }).catch(() => {});
    if (api && !api.killed) {
      api.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          api.kill('SIGKILL');
          resolve();
        }, 5_000);
        api.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    if (testContainer) {
      await run('docker', ['rm', '-f', testContainer]).catch(() => {});
    }
    if (testNetwork) {
      await run('docker', ['network', 'rm', testNetwork]).catch(() => {});
    }
    if (tmpDataDir) {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('A3: rejects before lab start and rejects dind/k8s with 409 ENV_NOT_READY', async () => {
    for (const env of ['sandbox', 'dind', 'k8s']) {
      const res = await fetch(`${baseUrl}/api/terminal/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ env, node: 'client' }),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe(TERMINAL_ERROR_CODES.ENV_NOT_READY);
    }
  });

  it('A1-A4, A6: full terminal session lifecycle, prompt, capabilities, security guards, and reset/delete', async () => {
    // Start fixture-gateway lab
    const startRes = await fetch(`${baseUrl}/api/labs/fixture-gateway/start`, {
      method: 'POST',
    });
    expect(startRes.status).toBe(200);

    // A3: invalid node name and node outside topology -> 400
    const badNodeRes = await fetch(`${baseUrl}/api/terminal/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ env: 'sandbox', node: 'sw-lan' }),
    });
    expect(badNodeRes.status).toBe(400);

    const missingNodeRes = await fetch(`${baseUrl}/api/terminal/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ env: 'sandbox', node: 'nonexistent' }),
    });
    expect(missingNodeRes.status).toBe(400);

    // A2: HTTP route refuses foreign Origin (403)
    const foreignHttpRes = await fetch(`${baseUrl}/api/terminal/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ env: 'sandbox', node: 'client' }),
    });
    expect(foreignHttpRes.status).toBe(403);

    // A1: create session on node "client"
    const s1Res = await fetch(`${baseUrl}/api/terminal/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ env: 'sandbox', node: 'client' }),
    });
    expect(s1Res.status).toBe(201);
    const s1 = (await s1Res.json()) as { id: string; token: string; node: string; env: string };
    expect(s1.node).toBe('client');
    expect(s1.env).toBe('sandbox');

    // A2: WS upgrade refuses foreign Origin, foreign Host, wrong token, unknown session id
    const badOrigin = await rawUpgrade(port, `/api/terminal/sessions/${s1.id}/ws?token=${s1.token}`, {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://evil.example',
    });
    expect(badOrigin.statusCode).toBe(403);

    const badHost = await rawUpgrade(port, `/api/terminal/sessions/${s1.id}/ws?token=${s1.token}`, {
      Host: `evil.example:${port}`,
      Origin: baseUrl,
    });
    expect(badHost.statusCode).toBe(403);

    const badToken = await rawUpgrade(port, `/api/terminal/sessions/${s1.id}/ws?token=${'0'.repeat(64)}`, {
      Host: `127.0.0.1:${port}`,
      Origin: baseUrl,
    });
    expect(badToken.statusCode).toBe(403);

    const badSession = await rawUpgrade(port, `/api/terminal/sessions/${'a'.repeat(12)}/ws?token=${s1.token}`, {
      Host: `127.0.0.1:${port}`,
      Origin: baseUrl,
    });
    expect(badSession.statusCode).toBe(403);

    // A1 & A6: connect real WebSocket to session 1
    const client = new TerminalWsClient(`ws://127.0.0.1:${port}/api/terminal/sessions/${s1.id}/ws?token=${s1.token}`);
    await client.open();

    // Prompt shows [client]
    await client.waitForOutput('[client]');

    // ip netns identify returns client
    client.sendInput('ip netns identify\n');
    const netnsOut = await client.waitForOutput('client\r\n');
    expect(netnsOut).toContain('client');

    // A6: no CAP_SYS_ADMIN (bit 21) in CapEff
    client.sendInput('grep CapEff /proc/self/status\n');
    const capOut = await client.waitForOutputMatch(/CapEff:\s+[0-9a-fA-F]{16}/);
    const capMatch = capOut.match(/CapEff:\s+([0-9a-fA-F]{16})/);
    expect(capMatch).not.toBeNull();
    const capEff = BigInt(`0x${capMatch![1]}`);
    expect(capEff & (1n << 21n)).toBe(0n);

    // A3: 4 sessions max, 5th returns 409 TERMINAL_BUSY
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${baseUrl}/api/terminal/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ env: 'sandbox', node: 'router' }),
      });
      expect(r.status).toBe(201);
    }
    const fifth = await fetch(`${baseUrl}/api/terminal/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ env: 'sandbox', node: 'server' }),
    });
    expect(fifth.status).toBe(409);
    expect(((await fifth.json()) as { error: { code: string } }).error.code).toBe(
      TERMINAL_ERROR_CODES.TERMINAL_BUSY,
    );

    // A4: Reset closes old WS, clears sessions, kills ttyd, and allows a new session
    const closePromise = client.waitForClose();
    const resetRes = await fetch(`${baseUrl}/api/labs/fixture-gateway/reset`, {
      method: 'POST',
    });
    expect(resetRes.status).toBe(200);

    const closed = await closePromise;
    expect(closed.code).toBe(1001);

    const listAfterReset = (await (await fetch(`${baseUrl}/api/terminal/sessions`)).json()) as unknown[];
    expect(listAfterReset).toEqual([]);

    const pgrepAfterReset = await run('docker', ['exec', testContainer, '/usr/bin/pgrep', '-x', 'ttyd']);
    expect(pgrepAfterReset.code).not.toBe(0);

    // New session works after Reset
    const s2Res = await fetch(`${baseUrl}/api/terminal/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ env: 'sandbox', node: 'server' }),
    });
    expect(s2Res.status).toBe(201);
    const s2 = (await s2Res.json()) as { id: string; token: string };
    const client2 = new TerminalWsClient(`ws://127.0.0.1:${port}/api/terminal/sessions/${s2.id}/ws?token=${s2.token}`);
    await client2.open();
    await client2.waitForOutput('[server]');
    client2.sendInput('ip netns identify\n');
    await client2.waitForOutput('server');

    // A4: DELETE /api/env/sandbox closes open WS and clears sessions
    const closePromise2 = client2.waitForClose();
    const delEnvRes = await fetch(`${baseUrl}/api/env/sandbox`, { method: 'DELETE' });
    expect(delEnvRes.status).toBe(200);
    const closed2 = await closePromise2;
    expect(closed2.code).toBe(1001);

    const listAfterDelete = (await (await fetch(`${baseUrl}/api/terminal/sessions`)).json()) as unknown[];
    expect(listAfterDelete).toEqual([]);
  }, 120_000);
});
