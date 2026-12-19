import fs from 'node:fs';
import {
  LabFileName,
  NodeName,
  Topology,
  splitInterfaceRef,
  type Lab,
  type Step,
} from '@net-dojo/shared';
import { sandboxImageTagPath } from '../config/paths.js';
import {
  assertOwnedName,
  executeDocker,
  isDockerNotFound,
  ProcessError,
  removeContainer,
  removeNetwork,
  type ContainerState,
} from '../docker/index.js';
import type { RunOptions, RunResult } from '../tools/exec.js';
import { installEgressFilter } from './egress-filter.js';

const TEST_SANDBOX_NAME_REGEX = /^net-dojo-test-[a-z0-9][a-z0-9-]{0,40}$/;

export function resolveSandboxName(
  envVar: 'NET_DOJO_SANDBOX_CONTAINER' | 'NET_DOJO_SANDBOX_NETWORK',
  fallback: string,
  value: string | undefined = process.env[envVar],
): string {
  if (value === undefined) return fallback;
  if (!TEST_SANDBOX_NAME_REGEX.test(value)) {
    throw new Error(
      `Invalid ${envVar} "${value}": test override must match ${TEST_SANDBOX_NAME_REGEX.source}`,
    );
  }
  return value;
}

export const SANDBOX_CONTAINER = resolveSandboxName('NET_DOJO_SANDBOX_CONTAINER', 'net-dojo-sandbox');
export const SANDBOX_NETWORK = resolveSandboxName('NET_DOJO_SANDBOX_NETWORK', 'net-dojo-net');

export const SANDBOX_TMPFS_PATHS = [
  '/tmp',
  '/run',
  '/var',
  '/root',
  '/home',
  '/srv/lab',
] as const;

/** Capability set of decision D12 in docs/ARCHITECTURE.md. */
export const SANDBOX_CAP_ADD = [
  'NET_ADMIN',
  'SYS_ADMIN',
  'NET_RAW',
  'NET_BIND_SERVICE',
  'SETPCAP',
  'SETUID',
  'SETGID',
  'CHOWN',
  'DAC_OVERRIDE',
  'FOWNER',
  'KILL',
  'SYS_CHROOT',
] as const;

const IP_BIN = '/usr/sbin/ip';
const SYSCTL_BIN = '/usr/sbin/sysctl';
const MKDIR_BIN = '/usr/bin/mkdir';
const TEE_BIN = '/usr/bin/tee';
const NODE_SHELL_BIN = '/usr/local/bin/node-shell';
const SANDBOX_IMAGE_TAG_REGEX = /^net-dojo-sandbox:[0-9a-f]{16}$/;

export interface SandboxTargetOptions {
  containerName?: string;
  networkName?: string;
  imageTag?: string;
}

export interface SandboxState {
  state: ContainerState;
  imageTag: string | null;
  startedAt: string | null;
}

function resolveTargets(options: SandboxTargetOptions = {}): {
  containerName: string;
  networkName: string;
} {
  const containerName = options.containerName ?? SANDBOX_CONTAINER;
  const networkName = options.networkName ?? SANDBOX_NETWORK;
  assertOwnedName(containerName);
  assertOwnedName(networkName);
  return { containerName, networkName };
}

export function readSandboxImageTag(): string {
  const tagPath = sandboxImageTagPath();
  if (!fs.existsSync(tagPath)) {
    throw new Error(`Sandbox image tag is missing at ${tagPath}: run npm run sandbox:build first`);
  }
  const tag = fs.readFileSync(tagPath, 'utf8').trim();
  if (!SANDBOX_IMAGE_TAG_REGEX.test(tag)) {
    throw new Error(
      `Invalid sandbox image tag "${tag}" at ${tagPath}: expected net-dojo-sandbox:<16-hex>. Run npm run sandbox:build first`,
    );
  }
  return tag;
}

export function buildSandboxRunArgs(
  containerName: string,
  networkName: string,
  imageTag: string,
): string[] {
  assertOwnedName(containerName);
  assertOwnedName(networkName);
  return [
    'run',
    '-d',
    '--name',
    containerName,
    '--network',
    networkName,
    '--read-only',
    '--init',
    ...SANDBOX_TMPFS_PATHS.flatMap((p) => ['--tmpfs', `${p}:rw,noexec,nosuid,nodev`]),
    '--cap-drop',
    'ALL',
    ...SANDBOX_CAP_ADD.flatMap((c) => ['--cap-add', c]),
    '--security-opt',
    'no-new-privileges',
    '--security-opt',
    'apparmor=unconfined',
    '--label',
    'net-dojo.managed=true',
    '--pull',
    'never',
    imageTag,
  ];
}

async function ensureInternalNetwork(networkName: string): Promise<void> {
  assertOwnedName(networkName);
  try {
    const res = await executeDocker(
      ['network', 'inspect', '--format', '{{.Name}}\t{{.Internal}}', networkName],
      { timeoutMs: 15_000 },
    );
    const [gotName, internal] = res.stdout.trim().split('\t');
    if (gotName === networkName) {
      if (internal === 'true') return;
      await removeNetwork(networkName);
    }
  } catch (err) {
    if (!(err instanceof ProcessError && isDockerNotFound(err.stderr, 'network', networkName))) throw err;
  }
  await executeDocker(['network', 'create', '--internal', networkName], { timeoutMs: 30_000 });
}

export async function execInContainer(
  containerName: string,
  argv: string[],
  options?: RunOptions,
): Promise<RunResult> {
  assertOwnedName(containerName);
  const dockerArgs =
    options?.input !== undefined
      ? ['exec', '-i', containerName, ...argv]
      : ['exec', containerName, ...argv];
  return executeDocker(dockerArgs, options);
}

export type ExecInNodeOptions = RunOptions;

export async function execInNode(
  containerName: string,
  node: string,
  argv: string[],
  options?: ExecInNodeOptions,
): Promise<RunResult> {
  NodeName.parse(node);
  return execInContainer(containerName, [NODE_SHELL_BIN, node, ...argv], options);
}

function validateSandboxLab(lab: Lab): Topology {
  if (lab.env !== 'sandbox' || !lab.topology) {
    throw new Error('Sandbox requires a lab with env "sandbox" and a topology');
  }
  const topology = Topology.parse(lab.topology);
  const nodeSet = new Set(topology.nodes);
  for (const step of lab.setup.steps) {
    NodeName.parse(step.node);
    if (!nodeSet.has(step.node)) {
      throw new Error(`Setup step references unknown node "${step.node}"`);
    }
    if ('file' in step) {
      LabFileName.parse(step.file);
    }
  }
  return topology;
}

async function buildTopology(containerName: string, topology: Topology, lab: Lab): Promise<void> {

  const rootBatchLines: string[] = [];
  const nodeIfaces = new Map<string, string[]>();
  for (const node of topology.nodes) {
    rootBatchLines.push(`netns add ${node}`);
    nodeIfaces.set(node, []);
  }

  interface BridgePlan {
    name: string;
    ns: string;
    peerIfaces: string[];
  }
  const bridges: BridgePlan[] = [];
  let peerCounter = 0;

  for (const link of topology.links) {
    if ('bridge' in link) {
      const ns = `sw-${link.bridge}`;
      rootBatchLines.push(`netns add ${ns}`);
      const peerIfaces: string[] = [];
      for (const memberRef of link.members) {
        const parsed = splitInterfaceRef(memberRef);
        if (!parsed) throw new Error(`Invalid interface reference: ${memberRef}`);
        const peer = `p_${peerCounter++}`;
        peerIfaces.push(peer);
        nodeIfaces.get(parsed.node)?.push(parsed.iface);
        rootBatchLines.push(
          `link add name ${parsed.iface} netns ${parsed.node} type veth peer name ${peer} netns ${ns}`,
        );
      }
      bridges.push({ name: link.bridge, ns, peerIfaces });
    } else {
      const a = splitInterfaceRef(link.a);
      const b = splitInterfaceRef(link.b);
      if (!a || !b) throw new Error(`Invalid veth link: ${link.a} <-> ${link.b}`);
      nodeIfaces.get(a.node)?.push(a.iface);
      nodeIfaces.get(b.node)?.push(b.iface);
      rootBatchLines.push(
        `link add name ${a.iface} netns ${a.node} type veth peer name ${b.iface} netns ${b.node}`,
      );
    }
  }

  // Create namespaces and veth pairs directly into target namespaces (D10, D11).
  await execInContainer(containerName, [IP_BIN, '-batch', '-'], {
    input: `${rootBatchLines.join('\n')}\n`,
    timeoutMs: 30_000,
  });

  // Configure each bridge inside its hidden sw-<bridge> namespace (D10).
  await Promise.all(
    bridges.map((br) => {
      const lines = [
        'link set dev lo up',
        `link add name ${br.name} type bridge`,
        `link set dev ${br.name} up`,
        ...br.peerIfaces.flatMap((peer) => [
          `link set dev ${peer} master ${br.name}`,
          `link set dev ${peer} up`,
        ]),
      ];
      return execInContainer(containerName, [IP_BIN, '-n', br.ns, '-batch', '-'], {
        input: `${lines.join('\n')}\n`,
        timeoutMs: 30_000,
      });
    }),
  );

  // Configure lo, interfaces, addresses and routes per node via ip -n <node> -batch -.
  await Promise.all(
    topology.nodes.map((node) => {
      const lines = ['link set dev lo up'];
      for (const iface of nodeIfaces.get(node) ?? []) {
        lines.push(`link set dev ${iface} up`);
      }
      for (const [ref, cidrs] of Object.entries(topology.addresses)) {
        const parsed = splitInterfaceRef(ref);
        if (parsed && parsed.node === node) {
          for (const cidr of cidrs) {
            lines.push(`addr add ${cidr} dev ${parsed.iface}`);
          }
        }
      }
      for (const route of topology.routes[node] ?? []) {
        const parts = ['route', 'add', route.to];
        if (route.via) parts.push('via', route.via);
        if (route.dev) parts.push('dev', route.dev);
        lines.push(parts.join(' '));
      }
      return execInContainer(containerName, [IP_BIN, '-n', node, '-batch', '-'], {
        input: `${lines.join('\n')}\n`,
        timeoutMs: 30_000,
      });
    }),
  );

  // Kernel trap: new network namespaces start with ip_forward=1; reset to 0 via node-shell.
  // Also create /srv/lab/<node> for lab config files.
  await Promise.all(
    topology.nodes.map(async (node) => {
      await execInNode(containerName, node, [SYSCTL_BIN, '-q', '-w', 'net.ipv4.ip_forward=0'], {
        timeoutMs: 15_000,
      });
      await execInNode(containerName, node, [MKDIR_BIN, '-p', `/srv/lab/${node}`], {
        timeoutMs: 15_000,
      });
    }),
  );

  await runSteps(containerName, lab.setup.steps);
}

export const DEFAULT_STEP_TIMEOUT_MS = 30_000;
export const MAX_STEP_TIMEOUT_MS = 300_000;

export function resolveStepTimeoutMs(step: Step, defaultTimeoutMs: number = DEFAULT_STEP_TIMEOUT_MS): number {
  if ('timeoutSec' in step && step.timeoutSec !== undefined) {
    return Math.min(Math.max(1_000, step.timeoutSec * 1000), MAX_STEP_TIMEOUT_MS);
  }
  return Math.min(defaultTimeoutMs, MAX_STEP_TIMEOUT_MS);
}

/** Runs setup or solution steps sequentially through node-shell. */
export async function runSteps(
  containerName: string,
  steps: readonly Step[],
): Promise<void> {
  assertOwnedName(containerName);
  for (const step of steps) {
    if ('file' in step) {
      await execInNode(
        containerName,
        step.node,
        [TEE_BIN, `/srv/lab/${step.node}/${step.file}`],
        { input: step.content, timeoutMs: 15_000 },
      );
    } else {
      const timeoutMs = resolveStepTimeoutMs(step, DEFAULT_STEP_TIMEOUT_MS);
      const timeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
      await execInNode(
        containerName,
        step.node,
        ['/usr/bin/timeout', '-k', '5', String(timeoutSec), ...step.argv],
        { timeoutMs: timeoutMs + 10_000 },
      );
    }
  }
}

/**
 * Starts a fresh network sandbox container and builds the topology of each lab in turn: one lab, or
 * the 8 incidents of an exam (docs/ARCHITECTURE.md "Thi thử"). `onLabReady(n)` runs after the n-th lab.
 */
export async function startSandbox(
  labs: Lab | readonly Lab[],
  options: SandboxTargetOptions = {},
  onLabReady?: (done: number) => void,
): Promise<void> {
  const list: readonly Lab[] = Array.isArray(labs) ? labs : [labs as Lab];
  const { containerName, networkName } = resolveTargets(options);
  const topologies = list.map(validateSandboxLab);
  const imageTag = options.imageTag ?? readSandboxImageTag();

  await removeContainer(containerName);
  await ensureInternalNetwork(networkName);

  const runArgs = buildSandboxRunArgs(containerName, networkName, imageTag);
  try {
    await executeDocker(runArgs, { timeoutMs: 30_000 });
    await installEgressFilter(containerName, networkName);
    for (const [i, lab] of list.entries()) {
      await buildTopology(containerName, topologies[i]!, lab);
      onLabReady?.(i + 1);
    }
  } catch (err) {
    await removeContainer(containerName).catch(() => {});
    throw err;
  }
}

/** Deletes the sandbox container and its internal network by exact name. */
export async function deleteSandbox(options: SandboxTargetOptions = {}): Promise<void> {
  const { containerName, networkName } = resolveTargets(options);
  await removeContainer(containerName);
  await removeNetwork(networkName);
}

/** Returns the current state, image tag and start timestamp of the sandbox container. */
export async function sandboxState(options: SandboxTargetOptions = {}): Promise<SandboxState> {
  const containerName = options.containerName ?? SANDBOX_CONTAINER;
  assertOwnedName(containerName);

  try {
    const res = await executeDocker(
      [
        'container',
        'inspect',
        '--format',
        '{{.Name}}\t{{.State.Running}}\t{{.Config.Image}}\t{{.State.StartedAt}}',
        containerName,
      ],
      { timeoutMs: 15_000 },
    );
    const [gotName, running, image, startedAt] = res.stdout.trim().split('\t');
    if (gotName !== `/${containerName}`) {
      return { state: 'absent', imageTag: null, startedAt: null };
    }
    return {
      state: running === 'true' ? 'running' : 'stopped',
      imageTag: image || null,
      startedAt: startedAt && startedAt !== '0001-01-01T00:00:00Z' ? startedAt : null,
    };
  } catch (err) {
    if (err instanceof ProcessError && isDockerNotFound(err.stderr, 'container', containerName)) {
      return { state: 'absent', imageTag: null, startedAt: null };
    }
    throw err;
  }
}
