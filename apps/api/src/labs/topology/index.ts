import { z } from 'zod';
import { ERROR_CODES, NodeName, type NodeState, type Topology } from '@net-dojo/shared';
import { ProcessError } from '../../docker/index.js';
import { SANDBOX_CONTAINER, execInContainer } from '../../env/sandbox.js';
import type { RunOptions, RunResult } from '../../tools/exec.js';
import { LabBusyError, LabRuntimeError } from '../runtime/errors.js';

const IP_BIN = '/usr/sbin/ip';
const DEFAULT_READ_TIMEOUT_MS = 10_000;
const NODE_VANISHED_RE =
  /Cannot open network namespace|No such file or directory|No such container|is not running|is restarting/i;

export type ContainerExecFn = (
  containerName: string,
  argv: string[],
  options?: RunOptions,
) => Promise<RunResult>;

export interface ReadTopologyOptions {
  containerName?: string;
  exec?: ContainerExecFn;
  timeoutMs?: number;
}

export class TopologyReadError extends LabRuntimeError {
  constructor(message = 'Failed to read live topology from sandbox') {
    super(message, ERROR_CODES.INTERNAL_ERROR, 500);
    this.name = 'TopologyReadError';
  }
}

const IpAddrEntrySchema = z.object({
  local: z.string().min(1),
  prefixlen: z.number().int().min(0).max(128),
});

const IpInterfaceSchema = z.object({
  ifname: z.string().min(1),
  operstate: z.string().optional(),
  flags: z.array(z.string()).optional(),
  addr_info: z.array(IpAddrEntrySchema).optional(),
});

const IpAddrOutputSchema = z.array(IpInterfaceSchema);

const IpRouteEntrySchema = z.object({
  dst: z.string().min(1),
  gateway: z.string().min(1).optional(),
  dev: z.string().min(1).optional(),
  type: z.string().optional(),
});

const IpRouteOutputSchema = z.array(IpRouteEntrySchema);

function isInterfaceUp(operstate: string | undefined, flags: readonly string[] | undefined): boolean {
  if (operstate === 'UP') return true;
  if (operstate === 'DOWN' || operstate === 'LOWERLAYERDOWN') return false;
  return Array.isArray(flags) && flags.includes('UP');
}

/** Returns true for IPv6 link-local addresses in fe80::/10 (0xfe80..0xfebf). */
export function isIPv6LinkLocal(addr: string): boolean {
  const bare = addr.toLowerCase().split('%')[0] ?? '';
  const colonIdx = bare.indexOf(':');
  if (colonIdx === -1) return false;
  const firstHextet = bare.slice(0, colonIdx);
  if (!/^[0-9a-f]{1,4}$/.test(firstHextet)) return false;
  const val = Number.parseInt(firstHextet, 16);
  return (val & 0xffc0) === 0xfe80;
}

function isMulticastPrefix(dst: string): boolean {
  const addr = (dst.split('/')[0] ?? '').toLowerCase();
  if (addr.includes(':')) {
    return /^ff[0-9a-f]{0,2}:/.test(addr);
  }
  const firstOctet = Number.parseInt(addr.split('.')[0] ?? '', 10);
  return Number.isInteger(firstOctet) && firstOctet >= 224 && firstOctet <= 239;
}

function parseJsonWithSchema<T>(raw: string, schema: z.ZodType<T>): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TopologyReadError();
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new TopologyReadError();
  }
  return result.data;
}

/** Maps `ip -j addr show` JSON to `NodeState['interfaces']`, skipping `lo` and `fe80::/10`. */
export function parseIpAddrJson(raw: string): NodeState['interfaces'] {
  const entries = parseJsonWithSchema(raw, IpAddrOutputSchema);
  const interfaces: NodeState['interfaces'] = [];

  for (const iface of entries) {
    if (iface.ifname === 'lo') continue;
    const addresses: string[] = [];
    for (const addr of iface.addr_info ?? []) {
      if (isIPv6LinkLocal(addr.local)) continue;
      addresses.push(`${addr.local}/${addr.prefixlen}`);
    }
    interfaces.push({
      name: iface.ifname,
      up: isInterfaceUp(iface.operstate, iface.flags),
      addresses,
    });
  }

  return interfaces;
}

/** Maps `ip -j route show` and `ip -j -6 route show` JSON to `NodeState['routes']`. */
export function parseIpRoutesJson(rawV4: string, rawV6: string): NodeState['routes'] {
  const v4Entries = parseJsonWithSchema(rawV4, IpRouteOutputSchema);
  const v6Entries = parseJsonWithSchema(rawV6, IpRouteOutputSchema);
  const routes: NodeState['routes'] = [];

  for (const route of [...v4Entries, ...v6Entries]) {
    if (route.type === 'multicast' || isMulticastPrefix(route.dst)) continue;
    const dstAddr = route.dst.split('/')[0] ?? '';
    if (isIPv6LinkLocal(dstAddr)) continue;

    routes.push({
      to: route.dst,
      ...(route.gateway ? { via: route.gateway } : {}),
      ...(route.dev ? { dev: route.dev } : {}),
    });
  }

  return routes;
}

async function runIpJson(
  exec: ContainerExecFn,
  containerName: string,
  node: string,
  args: string[],
  timeoutMs: number,
): Promise<string> {
  try {
    const res = await exec(containerName, [IP_BIN, '-n', node, '-j', ...args], { timeoutMs });
    return res.stdout;
  } catch (err) {
    if (err instanceof ProcessError && NODE_VANISHED_RE.test(err.stderr)) {
      throw new LabBusyError('Sandbox is busy with another operation');
    }
    throw new TopologyReadError();
  }
}

/** Reads live interfaces, addresses and routes for one sandbox node via `ip -n <node> -j`. */
export async function readNodeState(
  node: string,
  options: ReadTopologyOptions = {},
): Promise<NodeState> {
  const parsedNode = NodeName.parse(node);
  if (parsedNode.startsWith('sw-')) {
    throw new TopologyReadError();
  }

  const containerName = options.containerName ?? SANDBOX_CONTAINER;
  const exec = options.exec ?? execInContainer;
  const timeoutMs = options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS;

  const [addrRaw, routeV4Raw, routeV6Raw] = await Promise.all([
    runIpJson(exec, containerName, parsedNode, ['addr', 'show'], timeoutMs),
    runIpJson(exec, containerName, parsedNode, ['route', 'show'], timeoutMs),
    runIpJson(exec, containerName, parsedNode, ['-6', 'route', 'show'], timeoutMs),
  ]);

  return {
    node: parsedNode,
    interfaces: parseIpAddrJson(addrRaw),
    routes: parseIpRoutesJson(routeV4Raw, routeV6Raw),
  };
}

/** Reads live state for all declared nodes in `topology` without taking the sandbox lock. */
export async function readLiveTopology(
  topology: Topology,
  options: ReadTopologyOptions = {},
): Promise<NodeState[]> {
  return Promise.all(topology.nodes.map((node) => readNodeState(node, options)));
}
