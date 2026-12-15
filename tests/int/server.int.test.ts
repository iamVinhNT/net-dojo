import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// Runs the built API (npm run build first) as a real process: PRD AC33, plan AC2 and AC3.
const root = path.resolve(import.meta.dirname, '../..');
const mainJs = path.join(root, 'apps/api/dist/main.js');

let api: ChildProcess;
let port: number;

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

function rawGet(host: string, hostHeader: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port }, () => {
      sock.write(`GET /api/health HTTP/1.1\r\nHost: ${hostHeader}\r\nConnection: close\r\n\r\n`);
    });
    let data = '';
    sock.setEncoding('utf8');
    sock.on('data', (c: string) => (data += c));
    sock.on('end', () => {
      const status = Number(data.slice(9, 12));
      resolve({ status, body: data.slice(data.indexOf('\r\n\r\n') + 4) });
    });
    sock.on('error', reject);
  });
}

/** Resolves 'connected' if something accepts on host:port, else the error code (or 'TIMEOUT'). */
function connectResult(host: string): Promise<string> {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port, timeout: 2_000 });
    sock.once('connect', () => {
      sock.destroy();
      resolve('connected');
    });
    sock.once('timeout', () => {
      sock.destroy();
      resolve('TIMEOUT');
    });
    sock.once('error', (err: NodeJS.ErrnoException) => resolve(err.code ?? 'ERROR'));
  });
}

beforeAll(async () => {
  if (!fs.existsSync(mainJs)) throw new Error(`${mainJs} is missing: run npm run build first`);
  port = await freePort();
  api = spawn(process.execPath, [mainJs], {
    env: { ...process.env, NET_DOJO_API_PORT: String(port), NODE_ENV: 'production' },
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
    api.once('exit', (code) => reject(new Error(`API exited early with code ${code}`)));
  });
});

afterAll(async () => {
  if (api && api.exitCode === null) {
    const exited = new Promise((r) => api.once('exit', r));
    api.kill('SIGTERM');
    await exited;
  }
});

describe('API process', () => {
  it('answers GET /api/health on 127.0.0.1', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: '0.1.0' });
  });

  it('refuses a foreign Host header with 403 FORBIDDEN_HOST', async () => {
    const res = await rawGet('127.0.0.1', `evil.example:${port}`);
    expect(res.status).toBe(403);
    expect(JSON.parse(res.body)).toEqual({ error: { code: 'FORBIDDEN_HOST', message: 'Forbidden: invalid Host header' } });
  });

  it('refuses a DNS rebinding style Host header', async () => {
    const res = await rawGet('127.0.0.1', `127.0.0.1.evil.example:${port}`);
    expect(res.status).toBe(403);
  });

  it('does not listen on any non-loopback address of this machine', async () => {
    const addresses = Object.values(os.networkInterfaces())
      .flat()
      .filter((a): a is os.NetworkInterfaceInfo => Boolean(a) && !a!.internal)
      // Link-local IPv6 needs a scope id to connect; the API binds one IPv4 address, so it cannot listen there anyway.
      .filter((a) => !a.address.toLowerCase().startsWith('fe80:'))
      .map((a) => a.address);
    const results = await Promise.all(addresses.map(async (address) => [address, await connectResult(address)]));
    for (const [address, result] of results) {
      expect(result, address).not.toBe('connected');
    }
  });
});
