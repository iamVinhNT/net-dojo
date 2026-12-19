import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { deleteDind, dindState, ensureDind, readImagesLock, resetDindWorkload, type DindNames } from '../../apps/api/src/env/dind.js';
import { clearLabCache, reloadLabs } from '../../apps/api/src/labs/loader/index.js';
import { LabRuntime, clearSandboxLock, resetLabRuntime, setLabRuntime } from '../../apps/api/src/labs/runtime/index.js';
import { ProgressStore } from '../../apps/api/src/progress/index.js';
import { buildServer } from '../../apps/api/src/server/index.js';
import { _resetSessionManagerForTesting } from '../../apps/api/src/terminal/session-manager.js';
import { run, skipDocker, testName } from './helpers/sandbox.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DIND_FIXTURES_DIR = path.join(ROOT, 'tests/fixtures/labs');

function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g, '');
}

class TerminalWsClient {
  readonly ws: WebSocket;
  private output = '';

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

  async waitForOutput(pattern: RegExp | string, timeoutMs = 10_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const clean = stripAnsi(this.output);
      if (typeof pattern === 'string' ? clean.includes(pattern) : pattern.test(clean)) {
        return clean;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for ${String(pattern)} in output:\n${stripAnsi(this.output)}`);
  }

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

describe.skipIf(skipDocker)('dind-runtime integration (AC3, AC11, AC15)', () => {
  let dindNames: DindNames;
  let decoyContainer: string;
  let dataDir: string;
  let prevDataDir: string | undefined;
  let server: FastifyInstance;
  let port: number;

  beforeAll(async () => {
    dindNames = {
      container: testName('dind-rt-c'),
      network: testName('dind-rt-n'),
      volume: testName('dind-rt-v'),
    };
    decoyContainer = testName('dind-decoy');

    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-dind-rt-int-'));
    process.env.NET_DOJO_DATA_DIR = dataDir;

    clearSandboxLock();
    await _resetSessionManagerForTesting();

    const labs = reloadLabs(DIND_FIXTURES_DIR);
    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(dataDir, 'progress.json')),
      dind: {
        names: dindNames,
        ensureDind,
        resetDindWorkload,
        dindState,
      },
    });
    setLabRuntime(runtime);

    server = buildServer({ port: 0, logger: false });
    const address = await server.listen({ host: '127.0.0.1', port: 0 });
    port = Number(new URL(address).port);
  }, 120_000);

  afterAll(async () => {
    if (decoyContainer) {
      await run('docker', ['rm', '-f', decoyContainer]).catch(() => {});
    }
    await _resetSessionManagerForTesting();
    if (server) {
      await server.close().catch(() => {});
    }
    if (dindNames) {
      await deleteDind(dindNames).catch(() => {});
    }
    resetLabRuntime();
    clearSandboxLock();
    clearLabCache();
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    if (dataDir) {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 60_000);

  async function api(method: 'GET' | 'POST' | 'DELETE', urlPath: string, body?: unknown) {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  it(
    'starts dind fixture, fails Check, passes after solution, resets cleanly, and isolates dind WebSocket terminal',
    async () => {
      // Host decoy container must not appear inside dind terminal `docker ps`
      const images = readImagesLock();
      const busyboxHostImage = `${images.busybox!.ref}@${images.busybox!.digest}`;
      const decoyRes = await run('docker', [
        'run',
        '-d',
        '--rm',
        '--network',
        'none',
        '--name',
        decoyContainer,
        busyboxHostImage,
        'sleep',
        '180',
      ]);
      expect(decoyRes.code, decoyRes.stderr).toBe(0);

      // 1. Start the dind fixture lab
      const startRes = await api('POST', '/api/labs/fixture-dind/start');
      expect(startRes.status).toBe(200);
      expect(startRes.json.attempt.started).toBe(true);

      // 2. Check fails before solution
      const checkBefore = await api('POST', '/api/labs/fixture-dind/check');
      expect(checkBefore.status).toBe(200);
      expect(checkBefore.json.allPassed).toBe(false);

      // 3. Run the solution inside dind
      const labs = reloadLabs(DIND_FIXTURES_DIR);
      const fixture = labs.find((l) => l.id === 'fixture-dind')!;
      for (const step of fixture.solution.steps) {
        if ('argv' in step) {
          const solRes = await run('docker', ['exec', dindNames.container, ...step.argv]);
          expect(solRes.code, solRes.stderr).toBe(0);
        }
      }

      // 4. Check passes after solution
      const checkAfter = await api('POST', '/api/labs/fixture-dind/check');
      expect(checkAfter.status).toBe(200);
      expect(checkAfter.json.allPassed).toBe(true);

      // 5. Reset cleans up workload and re-runs setup, so Check fails again
      const resetRes = await api('POST', '/api/labs/fixture-dind/reset');
      expect(resetRes.status).toBe(200);
      expect(resetRes.json.attempt.passed).toBe(false);

      const checkReset = await api('POST', '/api/labs/fixture-dind/check');
      expect(checkReset.status).toBe(200);
      expect(checkReset.json.allPassed).toBe(false);

      // 6. Open terminal WebSocket to target `dind` and verify `docker ps` isolation
      const termRes = await api('POST', '/api/terminal/sessions', { env: 'dind', node: 'dind' });
      expect(termRes.status).toBe(201);
      const { id, token } = termRes.json as { id: string; token: string };

      const wsUrl = `ws://127.0.0.1:${port}/api/terminal/sessions/${id}/ws?token=${encodeURIComponent(token)}`;
      const client = new TerminalWsClient(wsUrl);
      try {
        await client.open();
        client.sendInput('docker ps --format "{{.Names}}"; echo __DONE__\n');
        const out = await client.waitForOutput('__DONE__', 15_000);
        expect(out).toContain('lab-setup-box');
        expect(out).not.toContain('lab-worker');
        expect(out).not.toContain(decoyContainer);

        client.sendInput(
          'echo "CRED=x${NET_DOJO_TTYD_CREDENTIAL}y"; grep -q NET_DOJO_TTYD_CREDENTIAL /proc/$$/environ; echo "ENV_HAS_CRED=$?"; echo __CRED_""DONE__\n',
        );
        const credOut = await client.waitForOutput('__CRED_DONE__', 10_000);
        expect(credOut).toContain('CRED=xy');
        expect(credOut).toContain('ENV_HAS_CRED=1');
      } finally {
        client.close();
      }

      // 7. Second Start of the same dind lab and Start with a leftover container both reset workload cleanly
      const leftoverRes = await run('docker', [
        'exec',
        dindNames.container,
        'docker',
        'run',
        '-d',
        '--name',
        'leftover-box',
        images.busybox!.ref,
        'sleep',
        '60',
      ]);
      expect(leftoverRes.code, leftoverRes.stderr).toBe(0);

      const secondStart = await api('POST', '/api/labs/fixture-dind/start');
      expect(secondStart.status).toBe(200);
      expect(secondStart.json.attempt.started).toBe(true);

      const innerPs = await run('docker', [
        'exec',
        dindNames.container,
        'docker',
        'ps',
        '-a',
        '--format',
        '{{.Names}}',
      ]);
      expect(innerPs.code, innerPs.stderr).toBe(0);
      expect(innerPs.stdout).toContain('lab-setup-box');
      expect(innerPs.stdout).not.toContain('leftover-box');
    },
    180_000,
  );
});
