import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  K8S_JOB_CREATE,
  K8S_JOB_DELETE,
  clusterState,
  ensureKindNetwork,
  makeCreateClusterRunner,
  makeDeleteClusterRunner,
} from '../../apps/api/src/env/k8s.js';
import {
  buildWorkstationImage,
  deleteWorkstation,
  ensureWorkstation,
  workstationState,
} from '../../apps/api/src/env/workstation.js';
import { resetJobManager, shutdownJobs, startJob } from '../../apps/api/src/jobs/index.js';
import { clearLabCache, reloadLabs } from '../../apps/api/src/labs/loader/index.js';
import { LabRuntime, clearSandboxLock, resetLabRuntime, setLabRuntime } from '../../apps/api/src/labs/runtime/index.js';
import { ProgressStore } from '../../apps/api/src/progress/index.js';
import { buildServer } from '../../apps/api/src/server/index.js';
import { _resetSessionManagerForTesting } from '../../apps/api/src/terminal/session-manager.js';
import { run, skipDocker, testName } from './helpers/sandbox.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const FIXTURES_DIR = path.join(ROOT, 'tests/fixtures/labs');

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

  async waitForOutput(pattern: RegExp | string, timeoutMs = 15_000): Promise<string> {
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

function snapshotHostKubeconfig(): { exists: boolean; sha256?: string; mtimeMs?: number } {
  const hostKubeconfig = path.join(os.homedir(), '.kube', 'config');
  if (!fs.existsSync(hostKubeconfig)) {
    return { exists: false };
  }
  const stat = fs.statSync(hostKubeconfig);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(hostKubeconfig)).digest('hex');
  return { exists: true, sha256, mtimeMs: stat.mtimeMs };
}

describe.skipIf(skipDocker)('k8s-runtime integration (AC6, AC10, AC13, AC15, AC16)', () => {
  const runHex = crypto.randomBytes(3).toString('hex');
  const clusterName = `net-dojo-test-k8s-${runHex}`;
  const networkName = testName('k8s-rt');
  const workstationContainer = testName('ws-rt');
  const decoyNetwork = `kind-decoy-${runHex}`;

  let dataDir: string;
  let kubeconfigPath: string;
  let prevDataDir: string | undefined;
  let server: FastifyInstance;
  let port: number;
  let initialHostKubeconfig: ReturnType<typeof snapshotHostKubeconfig>;

  beforeAll(async () => {
    initialHostKubeconfig = snapshotHostKubeconfig();
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-k8s-rt-int-'));
    kubeconfigPath = path.join(dataDir, 'kubeconfig');
    process.env.NET_DOJO_DATA_DIR = dataDir;

    clearSandboxLock();
    resetJobManager();
    await _resetSessionManagerForTesting();

    const labs = reloadLabs(FIXTURES_DIR);
    const k8sOpts = {
      clusterName,
      networkName,
      kubeconfigPath,
      dataDir,
    };
    const runtime = new LabRuntime({
      getLabs: () => labs,
      progress: new ProgressStore(path.join(dataDir, 'progress.json')),
      k8s: {
        clusterName,
        networkName,
        workstationContainer,
        clusterState: () => clusterState(k8sOpts),
        workstationState: () => workstationState(workstationContainer),
      },
    });
    setLabRuntime(runtime);

    server = buildServer({ port: 0, logger: false });
    const address = await server.listen({ host: '127.0.0.1', port: 0 });
    port = Number(new URL(address).port);
  }, 60_000);

  afterAll(async () => {
    await run('docker', ['network', 'rm', decoyNetwork]).catch(() => {});
    await _resetSessionManagerForTesting();
    await shutdownJobs(100);
    resetJobManager();
    if (server) {
      await server.close().catch(() => {});
    }
    await deleteWorkstation(workstationContainer).catch(() => {});
    await makeDeleteClusterRunner({ clusterName, networkName, kubeconfigPath, dataDir })({
      jobId: 'cleanup',
      signal: new AbortController().signal,
      emit: () => {},
      emitStatus: () => {},
      emitLine: () => {},
    }).catch(() => {});
    resetLabRuntime();
    clearSandboxLock();
    clearLabCache();
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    if (dataDir) {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 180_000);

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

  async function kubectlInWorkstation(args: string[]): Promise<string> {
    const res = await run('docker', [
      'exec',
      '--user',
      '1000:1000',
      workstationContainer,
      '/usr/local/bin/kubectl',
      '--kubeconfig',
      '/etc/net-dojo/kubeconfig',
      ...args,
    ]);
    expect(res.code, res.stderr).toBe(0);
    return res.stdout;
  }

  it(
    'creates cluster via job, runs fixture Start/Check/Reset without touching kube-system/default, exposes nft-ruleset view, runs workstation WS as uid 1000, and deletes cleanly',
    async () => {
      // Create decoy network to prove cleanup only removes test cluster + network
      const decoyRes = await run('docker', ['network', 'create', decoyNetwork]);
      expect(decoyRes.code, decoyRes.stderr).toBe(0);

      // 1. Create cluster + workstation via the job system
      const createRunner = makeCreateClusterRunner({
        clusterName,
        networkName,
        kubeconfigPath,
        dataDir,
        images: [],
      });
      const createJob = startJob(
        K8S_JOB_CREATE,
        'Create test k8s cluster',
        async (ctx) => {
          ctx.emitStatus('Ensuring kind network');
          await ensureKindNetwork(networkName);
          await createRunner(ctx);
          ctx.emitStatus('Building workstation image');
          await buildWorkstationImage({ dataDir, onLog: (m) => ctx.emitLine(m) });
          ctx.emitStatus('Starting workstation');
          await ensureWorkstation({
            container: workstationContainer,
            network: networkName,
            kubeconfigPath,
            baseDataDir: dataDir,
          });
        },
        { env: 'k8s' },
      );
      await createJob.promise;
      expect(createJob.state, createJob.error).toBe('succeeded');

      // 2. Start fixture-k8s and verify Check fails before solution
      const startRes = await api('POST', '/api/labs/fixture-k8s/start');
      expect(startRes.status).toBe(200);
      expect(startRes.json.attempt.started).toBe(true);

      const checkBefore = await api('POST', '/api/labs/fixture-k8s/check');
      expect(checkBefore.status).toBe(200);
      expect(checkBefore.json.allPassed).toBe(false);

      const kubeSystemBefore = await kubectlInWorkstation(['get', 'all,cm', '-n', 'kube-system', '-o', 'name']);
      const defaultBefore = await kubectlInWorkstation(['get', 'all,cm', '-n', 'default', '-o', 'name']);

      // 3. Apply solution steps inside workstation
      const labs = reloadLabs(FIXTURES_DIR);
      const fixture = labs.find((l) => l.id === 'fixture-k8s')!;
      for (const step of fixture.solution.steps) {
        if ('argv' in step) {
          const solRes = await run('docker', [
            'exec',
            '--user',
            '1000:1000',
            workstationContainer,
            ...step.argv,
          ]);
          expect(solRes.code, solRes.stderr).toBe(0);
        }
      }

      // 4. Check passes after solution
      const checkAfter = await api('POST', '/api/labs/fixture-k8s/check');
      expect(checkAfter.status).toBe(200);
      expect(checkAfter.json.allPassed).toBe(true);

      // 5. Reset recreates lab-fixture and Check fails again; kube-system & default unchanged
      const resetRes = await api('POST', '/api/labs/fixture-k8s/reset');
      expect(resetRes.status).toBe(200);
      expect(resetRes.json.attempt.passed).toBe(false);

      const checkReset = await api('POST', '/api/labs/fixture-k8s/check');
      expect(checkReset.status).toBe(200);
      expect(checkReset.json.allPassed).toBe(false);

      const kubeSystemAfter = await kubectlInWorkstation(['get', 'all,cm', '-n', 'kube-system', '-o', 'name']);
      const defaultAfter = await kubectlInWorkstation(['get', 'all,cm', '-n', 'default', '-o', 'name']);
      expect(kubeSystemAfter).toBe(kubeSystemBefore);
      expect(defaultAfter).toBe(defaultBefore);

      // 6. Create a Service and verify nft-ruleset node view shows kube-proxy table
      await kubectlInWorkstation([
        '-n',
        'lab-fixture',
        'create',
        'service',
        'clusterip',
        'demo-svc',
        '--tcp=80:80',
      ]);

      const nodesRes = await api('GET', '/api/env/k8s/nodes');
      expect(nodesRes.status).toBe(200);
      const nodes = nodesRes.json.nodes as string[];
      expect(nodes).toContain(`${clusterName}-control-plane`);

      const nftRes = await api(
        'GET',
        `/api/env/k8s/nodes/${encodeURIComponent(`${clusterName}-control-plane`)}/views/nft-ruleset`,
      );
      expect(nftRes.status).toBe(200);
      expect(nftRes.json.output).toContain('kube-proxy');

      // AC7: exercise the remaining node views on the control-plane node
      const cpEncoded = encodeURIComponent(`${clusterName}-control-plane`);
      const iptablesRes = await api('GET', `/api/env/k8s/nodes/${cpEncoded}/views/iptables-save`);
      expect(iptablesRes.status).toBe(200);
      expect(typeof iptablesRes.json.output).toBe('string');
      expect(iptablesRes.json.output.trim().length).toBeGreaterThan(0);

      const ipRouteRes = await api('GET', `/api/env/k8s/nodes/${cpEncoded}/views/ip-route`);
      expect(ipRouteRes.status).toBe(200);
      expect(typeof ipRouteRes.json.output).toBe('string');
      const routes = JSON.parse(ipRouteRes.json.output) as Array<{ dst?: unknown; dev?: unknown }>;
      expect(Array.isArray(routes)).toBe(true);
      expect(routes.length).toBeGreaterThan(0);
      expect(routes.some((r) => typeof r.dst === 'string' && typeof r.dev === 'string')).toBe(true);

      const conntrackRes = await api('GET', `/api/env/k8s/nodes/${cpEncoded}/views/conntrack`);
      expect(conntrackRes.status).toBe(200);
      expect(typeof conntrackRes.json.output).toBe('string');
      const ctOut = conntrackRes.json.output.trim();
      expect(
        ctOut === '' || /\b(tcp|udp|icmp|flow entries)\b/i.test(ctOut),
        `unexpected conntrack output: ${ctOut.slice(0, 200)}`,
      ).toBe(true);

      // 7. Workstation terminal WebSocket runs kubectl get ns as uid 1000
      const termRes = await api('POST', '/api/terminal/sessions', {
        env: 'k8s',
        node: 'workstation',
      });
      expect(termRes.status).toBe(201);
      const { id, token } = termRes.json as { id: string; token: string };

      const wsUrl = `ws://127.0.0.1:${port}/api/terminal/sessions/${id}/ws?token=${encodeURIComponent(token)}`;
      const client = new TerminalWsClient(wsUrl);
      try {
        await client.open();
        client.sendInput(
          'echo "UID=$(id -u)"; kubectl --kubeconfig /etc/net-dojo/kubeconfig get ns; echo __K8S_""DONE__\n',
        );
        const wsOut = await client.waitForOutput('__K8S_DONE__', 15_000);
        expect(wsOut).toContain('UID=1000');
        expect(wsOut).toContain('lab-fixture');
      } finally {
        client.close();
      }

      // 8. Delete removes only test cluster, workstation, and network; decoy & ~/.kube/config untouched
      const deleteRunner = makeDeleteClusterRunner({
        clusterName,
        networkName,
        kubeconfigPath,
        dataDir,
      });
      const deleteJob = startJob(
        K8S_JOB_DELETE,
        'Delete test k8s cluster',
        async (ctx) => {
          await deleteWorkstation(workstationContainer);
          await deleteRunner(ctx);
        },
        { env: 'k8s' },
      );
      await deleteJob.promise;
      expect(deleteJob.state, deleteJob.error).toBe('succeeded');

      expect(await workstationState(workstationContainer)).toBe('absent');
      const netInspect = await run('docker', ['network', 'inspect', networkName]);
      expect(netInspect.code).not.toBe(0);

      // AC7: DELETE+DELETE on an already-deleted cluster is safe and succeeds cleanly
      const deleteJob2 = startJob(
        K8S_JOB_DELETE,
        'Delete test k8s cluster (second call)',
        async (ctx) => {
          await deleteWorkstation(workstationContainer);
          await deleteRunner(ctx);
        },
        { env: 'k8s' },
      );
      await deleteJob2.promise;
      expect(deleteJob2.state, deleteJob2.error).toBe('succeeded');
      expect(await workstationState(workstationContainer)).toBe('absent');
      expect((await clusterState({ clusterName, networkName, kubeconfigPath, dataDir })).state).toBe('absent');

      const decoyInspect = await run('docker', ['network', 'inspect', decoyNetwork]);
      expect(decoyInspect.code).toBe(0);

      expect(snapshotHostKubeconfig()).toEqual(initialHostKubeconfig);
    },
    360_000,
  );
});
