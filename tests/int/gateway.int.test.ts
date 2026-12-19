import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installEnvoyGateway } from '../../apps/api/src/env/gateway.js';
import {
  K8S_JOB_CREATE,
  K8S_JOB_DELETE,
  ensureKindNetwork,
  loadImagesLock,
  makeCreateClusterRunner,
  makeDeleteClusterRunner,
} from '../../apps/api/src/env/k8s.js';
import {
  ENVOY_GATEWAY_MANIFEST_CONTAINER_PATH,
  buildWorkstationImage,
  deleteWorkstation,
  ensureWorkstation,
  workstationState,
} from '../../apps/api/src/env/workstation.js';
import { resetJobManager, shutdownJobs, startJob } from '../../apps/api/src/jobs/index.js';
import { run, skipDocker, testName } from './helpers/sandbox.js';

function runWithStdin(
  file: string,
  args: string[],
  stdin: string,
  timeoutMs = 60_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += String(d);
    });
    child.stderr.on('data', (d) => {
      stderr += String(d);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.stdin.end(stdin);
  });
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

function parseMemToMiB(raw: string): number {
  const used = raw.split('/')[0]?.trim() ?? '';
  const m = /^([0-9.]+)\s*(B|KiB|MiB|GiB|KB|MB|GB)$/i.exec(used);
  if (!m) return 0;
  const val = Number.parseFloat(m[1]!);
  const unit = m[2]!.toLowerCase();
  if (unit === 'b') return val / (1024 * 1024);
  if (unit === 'kib') return val / 1024;
  if (unit === 'mib') return val;
  if (unit === 'gib') return val * 1024;
  if (unit === 'kb') return (val * 1000) / (1024 * 1024);
  if (unit === 'mb') return (val * 1e6) / (1024 * 1024);
  if (unit === 'gb') return (val * 1e9) / (1024 * 1024);
  return 0;
}

function parseSizeToMiB(raw: string): number {
  const m = /^([0-9.]+)\s*(B|KB|MB|GB|KiB|MiB|GiB)$/i.exec(raw.trim());
  if (!m) return 0;
  const val = Number.parseFloat(m[1]!);
  const unit = m[2]!.toLowerCase();
  if (unit === 'b') return val / (1024 * 1024);
  if (unit === 'kb') return (val * 1000) / (1024 * 1024);
  if (unit === 'mb') return (val * 1e6) / (1024 * 1024);
  if (unit === 'gb') return (val * 1e9) / (1024 * 1024);
  if (unit === 'kib') return val / 1024;
  if (unit === 'mib') return val;
  if (unit === 'gib') return val * 1024;
  return 0;
}

interface K8sPodList {
  items: Array<{
    metadata: { name: string; namespace: string; labels?: Record<string, string> };
    status?: {
      phase?: string;
      conditions?: Array<{ type: string; status: string }>;
      containerStatuses?: Array<{ name: string; image: string; imageID: string; ready: boolean }>;
      initContainerStatuses?: Array<{ name: string; image: string; imageID: string; ready: boolean }>;
    };
  }>;
}

describe.skipIf(skipDocker)('envoy-gateway offline integration (AC9, OQ2, C-D7)', () => {
  const runHex = crypto.randomBytes(3).toString('hex');
  const clusterName = `net-dojo-test-k8s-${runHex}`;
  const networkName = testName('gw-net');
  const workstationContainer = testName('gw-ws');
  const decoyNetwork = `kind-decoy-${runHex}`;

  let dataDir: string;
  let kubeconfigPath: string;
  let prevDataDir: string | undefined;
  let initialHostKubeconfig: ReturnType<typeof snapshotHostKubeconfig>;

  beforeAll(() => {
    initialHostKubeconfig = snapshotHostKubeconfig();
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-gw-int-'));
    kubeconfigPath = path.join(dataDir, 'kubeconfig');
    process.env.NET_DOJO_DATA_DIR = dataDir;
    resetJobManager();
  });

  afterAll(async () => {
    await run('docker', ['network', 'rm', decoyNetwork]).catch(() => {});
    await shutdownJobs(100);
    resetJobManager();
    await deleteWorkstation(workstationContainer).catch(() => {});
    await makeDeleteClusterRunner({ clusterName, networkName, kubeconfigPath, dataDir })({
      jobId: 'cleanup',
      signal: new AbortController().signal,
      emit: () => {},
      emitStatus: () => {},
      emitLine: () => {},
    }).catch(() => {});
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    if (dataDir) {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 180_000);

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
    'installs Envoy Gateway offline, provisions a Gateway data plane with locked images and no pulls, and deletes cleanly',
    async () => {
      const decoyRes = await run('docker', ['network', 'create', decoyNetwork]);
      expect(decoyRes.code, decoyRes.stderr).toBe(0);

      const lock = loadImagesLock();
      const egImage = lock['envoy-gateway']!;
      const epImage = lock['envoy-proxy']!;
      expect(egImage).toBeDefined();
      expect(epImage).toBeDefined();
      const allKindImages = Object.values(lock).filter((img) => img.use.includes('kind'));

      // 1. Create cluster with default preload (all use: ['kind'] images in versions/images.lock.json),
      // build/start workstation, and install Envoy Gateway.
      const createRunner = makeCreateClusterRunner({
        clusterName,
        networkName,
        kubeconfigPath,
        dataDir,
      });

      const createJob = startJob(
        K8S_JOB_CREATE,
        'Create test k8s cluster with Envoy Gateway',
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
          ctx.emitStatus('Installing Envoy Gateway');
          try {
            await installEnvoyGateway({
              container: workstationContainer,
              signal: ctx.signal,
              onLog: (m) => ctx.emitLine(m),
            });
          } catch (err) {
            const pods = await run('docker', [
              'exec',
              '--user',
              '1000:1000',
              workstationContainer,
              '/usr/local/bin/kubectl',
              '--kubeconfig',
              '/etc/net-dojo/kubeconfig',
              '-n',
              'envoy-gateway-system',
              'get',
              'pods,events',
              '-o',
              'wide',
            ]);
            const crictlDiag = await run('docker', ['exec', `${clusterName}-worker2`, 'crictl', 'images']);
            const ctrDiag = await run('docker', ['exec', `${clusterName}-worker2`, 'ctr', '-n', 'k8s.io', 'images', 'ls']);
            console.error(
              'DIAG envoy-gateway-system:\n',
              pods.stdout,
              pods.stderr,
              '\nDIAG crictl:\n',
              crictlDiag.stdout,
              '\nDIAG ctr:\n',
              ctrDiag.stdout,
            );
            throw err;
          }
        },
        { env: 'k8s' },
      );

      await createJob.promise;
      expect(createJob.state, createJob.error).toBe('succeeded');

      // 2. Verify manifest exists in workstation and installEnvoyGateway is idempotent
      const manifestCheck = await run('docker', [
        'exec',
        '--user',
        '1000:1000',
        workstationContainer,
        'test',
        '-r',
        ENVOY_GATEWAY_MANIFEST_CONTAINER_PATH,
      ]);
      expect(manifestCheck.code).toBe(0);

      await installEnvoyGateway({ container: workstationContainer, waitTimeoutMs: 60_000 });

      // 3. Deployment envoy-gateway is Available
      const availOut = await kubectlInWorkstation([
        '-n',
        'envoy-gateway-system',
        'get',
        'deployment',
        'envoy-gateway',
        '-o',
        'jsonpath={.status.conditions[?(@.type=="Available")].status}',
      ]);
      expect(availOut.trim()).toBe('True');

      // 4. Create GatewayClass and Gateway in a lab-* namespace
      const gatewayManifest = [
        'apiVersion: gateway.networking.k8s.io/v1',
        'kind: GatewayClass',
        'metadata:',
        '  name: eg',
        'spec:',
        '  controllerName: gateway.envoyproxy.io/gatewayclass-controller',
        '---',
        'apiVersion: v1',
        'kind: Namespace',
        'metadata:',
        '  name: lab-gateway-test',
        '---',
        'apiVersion: gateway.networking.k8s.io/v1',
        'kind: Gateway',
        'metadata:',
        '  name: eg-gateway',
        '  namespace: lab-gateway-test',
        'spec:',
        '  gatewayClassName: eg',
        '  listeners:',
        '    - name: http',
        '      protocol: HTTP',
        '      port: 80',
        '',
      ].join('\n');

      const applyGateway = await runWithStdin(
        'docker',
        [
          'exec',
          '-i',
          '--user',
          '1000:1000',
          workstationContainer,
          '/usr/local/bin/kubectl',
          '--kubeconfig',
          '/etc/net-dojo/kubeconfig',
          'apply',
          '-f',
          '-',
        ],
        gatewayManifest,
      );
      expect(applyGateway.code, applyGateway.stderr).toBe(0);

      // 5. Wait for Envoy Gateway to create the proxy pod, then wait until it is Ready
      const podDeadline = Date.now() + 60_000;
      let proxyPodName = '';
      while (Date.now() < podDeadline) {
        const out = await kubectlInWorkstation([
          '-n',
          'envoy-gateway-system',
          'get',
          'pods',
          '-l',
          'gateway.envoyproxy.io/owning-gateway-name=eg-gateway',
          '-o',
          'name',
        ]);
        if (out.trim()) {
          proxyPodName = out.trim();
          break;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      expect(proxyPodName, 'Envoy proxy pod was not created').toBeTruthy();

      const waitProxy = await run(
        'docker',
        [
          'exec',
          '--user',
          '1000:1000',
          workstationContainer,
          '/usr/local/bin/kubectl',
          '--kubeconfig',
          '/etc/net-dojo/kubeconfig',
          '-n',
          'envoy-gateway-system',
          'wait',
          '--for=condition=Ready',
          'pod',
          '-l',
          'gateway.envoyproxy.io/owning-gateway-name=eg-gateway',
          '--timeout=120s',
        ],
        135_000,
      );
      expect(waitProxy.code, waitProxy.stderr).toBe(0);

      // 6. Verify every pod in envoy-gateway-system uses the locked images and no image was pulled
      const podsJson = await kubectlInWorkstation(['-n', 'envoy-gateway-system', 'get', 'pods', '-o', 'json']);
      const podList = JSON.parse(podsJson) as K8sPodList;
      expect(podList.items.length).toBeGreaterThanOrEqual(2);

      const proxyPods = podList.items.filter(
        (p) => p.metadata.labels?.['gateway.envoyproxy.io/owning-gateway-name'] === 'eg-gateway',
      );
      expect(proxyPods.length).toBeGreaterThanOrEqual(1);

      // Resolve the imported containerd image IDs for the locked refs on the node
      const expectedImageIds = new Set<string>();
      for (const img of [egImage, epImage]) {
        const hostInspect = await run('docker', [
          'image',
          'inspect',
          '--format',
          '{{json .RepoDigests}}',
          `${img.ref}@${img.digest}`,
        ]);
        expect(hostInspect.code, hostInspect.stderr).toBe(0);
        expect(hostInspect.stdout).toContain(img.digest);

        const crictlInspect = await run('docker', [
          'exec',
          `${clusterName}-control-plane`,
          'crictl',
          'inspecti',
          '-o',
          'json',
          img.ref,
        ]);
        expect(crictlInspect.code, crictlInspect.stderr).toBe(0);
        const parsed = JSON.parse(crictlInspect.stdout) as { status?: { id?: string } };
        expect(parsed.status?.id).toBeTruthy();
        expectedImageIds.add(img.digest);
        expectedImageIds.add(parsed.status!.id!);
      }

      for (const pod of podList.items) {
        const statuses = [
          ...(pod.status?.containerStatuses ?? []),
          ...(pod.status?.initContainerStatuses ?? []),
        ];
        expect(statuses.length).toBeGreaterThan(0);
        for (const cs of statuses) {
          const matchesImported =
            expectedImageIds.has(cs.imageID) ||
            [...expectedImageIds].some((id) => cs.imageID.endsWith(id));
          expect(
            matchesImported,
            `Pod ${pod.metadata.name} container ${cs.name} imageID "${cs.imageID}" does not match locked imported IDs (${[...expectedImageIds].join(', ')})`,
          ).toBe(true);
        }
      }

      const eventsOut = await kubectlInWorkstation(['-n', 'envoy-gateway-system', 'get', 'events']);
      expect(eventsOut).not.toContain('Pulling image');
      const allEventNames = await kubectlInWorkstation(['get', 'events', '-A', '-o', 'name']);
      expect(allEventNames.trim().length, 'expected events to be visible across namespaces').toBeGreaterThan(0);
      const allEventsOut = await kubectlInWorkstation(['get', 'events', '-A', '--field-selector', 'reason=Pulling', '-o', 'name']);
      expect(allEventsOut.trim(), 'expected no Pulling events in any namespace').toBe('');

      // 7. Measure RAM of kind node containers and added image size against OQ2 limits
      const nodes = [`${clusterName}-control-plane`, `${clusterName}-worker`, `${clusterName}-worker2`];
      for (const node of nodes) {
        const nodeCrictl = await run('docker', ['exec', node, 'crictl', 'images']);
        expect(nodeCrictl.code, nodeCrictl.stderr).toBe(0);
        for (const img of allKindImages) {
          const idx = img.ref.lastIndexOf(':');
          const repo = img.ref.slice(0, idx);
          const tag = img.ref.slice(idx + 1);
          const hasImg = nodeCrictl.stdout
            .split('\n')
            .some((line) => line.includes(repo) && line.includes(tag));
          expect(hasImg, `Node ${node} missing locked kind image ${img.ref}`).toBe(true);
        }
      }
      const statsRes = await run('docker', [
        'stats',
        '--no-stream',
        '--format',
        '{{.Name}}\t{{.MemUsage}}',
        ...nodes,
      ]);
      expect(statsRes.code, statsRes.stderr).toBe(0);
      let totalRamMiB = 0;
      for (const line of statsRes.stdout.trim().split('\n')) {
        const parts = line.split('\t');
        if (parts[1]) {
          totalRamMiB += parseMemToMiB(parts[1]);
        }
      }

      const crictlRes = await run('docker', ['exec', nodes[0]!, 'crictl', 'images']);
      expect(crictlRes.code, crictlRes.stderr).toBe(0);
      let addedImageMiB = 0;
      for (const line of crictlRes.stdout.split('\n')) {
        if (line.includes('envoyproxy/gateway') || line.includes('envoyproxy/envoy')) {
          const cols = line.trim().split(/\s+/);
          const sizeCol = cols[cols.length - 1] ?? '';
          addedImageMiB += parseSizeToMiB(sizeCol);
        }
      }

      console.info(
        `[OQ2 measurement] cluster+controller RAM: ${totalRamMiB.toFixed(1)} MiB (limit 6144 MiB), added images: ${addedImageMiB.toFixed(1)} MiB (limit 1024 MiB)`,
      );
      expect(totalRamMiB).toBeGreaterThan(0);
      expect(totalRamMiB).toBeLessThanOrEqual(6 * 1024);
      expect(addedImageMiB).toBeGreaterThan(0);
      expect(addedImageMiB).toBeLessThanOrEqual(1024);

      // 8. Delete removes everything cleanly; decoy network and ~/.kube/config untouched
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

      const decoyInspect = await run('docker', ['network', 'inspect', decoyNetwork]);
      expect(decoyInspect.code).toBe(0);

      expect(snapshotHostKubeconfig()).toEqual(initialHostKubeconfig);
    },
    480_000,
  );
});
