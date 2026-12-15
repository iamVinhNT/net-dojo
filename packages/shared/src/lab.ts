import { z } from 'zod';
import { LabId, NodeName, EnvName } from './ids.js';

// Lab schema (docs/ARCHITECTURE.md "Schema lab", design 7.4). Every string that can reach an argv
// passes an allow-list here; the loader adds the cross-checks that need the whole lab.

const NAME = /^[a-z][a-z0-9-]{0,14}$/;
const IFACE_REF = /^([a-z][a-z0-9-]{0,14}):([a-z][a-z0-9-]{0,14})$/;

/** Names that exist in the root namespace of the sandbox container: never a lab bridge (D10). */
export const RESERVED_BRIDGE_NAMES = ['lo', 'eth0'] as const;

export const CompetencyId = z
  .string()
  .regex(/^net\.(0|[1-9]|1[0-2])\.[a-z][a-z0-9-]{0,40}$/, 'Invalid competency id: expected net.<module>.<skill>');
export type CompetencyId = z.infer<typeof CompetencyId>;

export const CheckId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'Invalid check id');
export type CheckId = z.infer<typeof CheckId>;

export const InterfaceName = z
  .string()
  .regex(NAME, 'Invalid interface name: lowercase letter first, then lowercase letters, digits or hyphens, at most 15 characters');

/** `<node>:<interface>`, for example `client:eth0`. */
export const InterfaceRef = z
  .string()
  .regex(IFACE_REF, 'Invalid interface reference: expected <node>:<interface>')
  .refine((r) => !r.startsWith('sw-'), 'Invalid interface reference: the sw- node prefix is reserved (D10)')
  .refine((r) => !r.endsWith(':lo'), 'Invalid interface reference: lo cannot be linked');
export type InterfaceRef = z.infer<typeof InterfaceRef>;

/** Splits `<node>:<interface>`; undefined when the reference is malformed. */
export function splitInterfaceRef(ref: string): { node: string; iface: string } | undefined {
  const m = IFACE_REF.exec(ref);
  return m ? { node: m[1]!, iface: m[2]! } : undefined;
}

// ---------- Addresses ----------

function parseIPv4(s: string): number | undefined {
  const parts = s.split('.');
  if (parts.length !== 4) return undefined;
  let n = 0;
  for (const p of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255) return undefined;
    n = n * 256 + Number(p);
  }
  return n;
}

/** Normalized IPv6 address (lowercase, compressed) via the WHATWG URL parser, or undefined. */
function normalizeIPv6(s: string): string | undefined {
  if (!/^[0-9a-fA-F:.]+$/.test(s) || !s.includes(':')) return undefined;
  try {
    return new URL(`http://[${s}]/`).hostname.slice(1, -1);
  } catch {
    return undefined;
  }
}

const V4_ALLOWED: Array<[number, number]> = [
  [parseIPv4('10.0.0.0')!, 8],
  [parseIPv4('192.0.2.0')!, 24],
  [parseIPv4('198.51.100.0')!, 24],
  [parseIPv4('203.0.113.0')!, 24],
];
const V6_ALLOWED_BITS = 32; // 2001:db8::/32

/** Prefix length of the allowed range that holds `ip`, or undefined when no range does. */
function allowedRangeBits(ip: string): number | undefined {
  const v4 = parseIPv4(ip);
  if (v4 !== undefined) {
    return V4_ALLOWED.find(([net, bits]) => Math.floor(v4 / 2 ** (32 - bits)) === Math.floor(net / 2 ** (32 - bits)))?.[1];
  }
  const v6 = normalizeIPv6(ip);
  return v6 !== undefined && /^2001:db8(:|$)/.test(v6) ? V6_ALLOWED_BITS : undefined;
}

/** Address ranges a topology may use, so labs never clash with the host LAN or VPN (AGENTS.md Traps). */
export function isAllowedLabAddress(ip: string): boolean {
  return allowedRangeBits(ip) !== undefined;
}

export function isIPAddress(s: string): boolean {
  return parseIPv4(s) !== undefined || normalizeIPv6(s) !== undefined;
}

/** An IP address of the lab ranges. */
export const LabIP = z.string().refine(isAllowedLabAddress, 'Address must be in 10.0.0.0/8, 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 or 2001:db8::/32');

/** `<ip>/<prefix>` whose whole network lies in one lab range (so no prefix reaches outside it). */
export const LabCidr = z.string().refine((s) => {
  const [ip, len, extra] = s.split('/');
  if (ip === undefined || len === undefined || extra !== undefined || !/^(0|[1-9]\d{0,2})$/.test(len)) return false;
  const max = parseIPv4(ip) !== undefined ? 32 : 128;
  const rangeBits = allowedRangeBits(ip);
  return rangeBits !== undefined && Number(len) >= rangeBits && Number(len) <= max;
}, 'Expected <ip>/<prefix> inside 10.0.0.0/8, 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 or 2001:db8::/32');

/** Suffixes reserved for private or documentation use (RFC 6761, RFC 8375, ICANN .internal), plus reverse zones. */
const LAB_DNS_SUFFIX = /\.(test|example|internal|home\.arpa|in-addr\.arpa|ip6\.arpa)$/;
const DNS_SHAPE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function isLabDnsName(s: string): boolean {
  return s.length <= 253 && DNS_SHAPE.test(s) && LAB_DNS_SUFFIX.test(s);
}

/** A DNS name used inside the lab: never a real Internet name, so no check depends on the Internet. */
export const DnsName = z.string().refine(isLabDnsName, 'DNS name must end in .test, .example, .internal, .home.arpa or a reverse zone');

/** Where a probe goes: a lab address or a lab DNS name. */
export const Target = z.string().refine((s) => isAllowedLabAddress(s) || isLabDnsName(s), 'Target must be a lab address or a lab DNS name');

// ---------- Topology ----------

export const VethLink = z.strictObject({ a: InterfaceRef, b: InterfaceRef });
export const BridgeLink = z.strictObject({
  bridge: InterfaceName.refine((n) => !(RESERVED_BRIDGE_NAMES as readonly string[]).includes(n), 'Bridge name is reserved (D10)'),
  members: z.array(InterfaceRef).min(2, 'A bridge needs at least 2 members'),
});
export const Link = z.union([VethLink, BridgeLink]);
export type Link = z.infer<typeof Link>;

export const Route = z.strictObject({
  to: z.union([z.literal('default'), LabCidr]),
  via: LabIP.optional(),
  dev: InterfaceName.optional(),
}).refine((r) => r.via !== undefined || r.dev !== undefined, 'A route needs via or dev');
export type Route = z.infer<typeof Route>;

export const Topology = z
  .strictObject({
    nodes: z.array(NodeName).min(1).max(24),
    links: z.array(Link).default([]),
    addresses: z.record(InterfaceRef, z.array(LabCidr).min(1)).default({}),
    routes: z.record(NodeName, z.array(Route).min(1)).default({}),
  })
  .superRefine((t, ctx) => {
    const nodes = new Set(t.nodes);
    if (nodes.size !== t.nodes.length) ctx.addIssue({ code: 'custom', path: ['nodes'], message: 'Node names must be unique' });
    const ifaces = new Set<string>();
    const useIface = (ref: string, path: (string | number)[]) => {
      const parsed = splitInterfaceRef(ref);
      if (!parsed) return; // the field validator already reported the malformed reference
      const { node } = parsed;
      if (!nodes.has(node)) ctx.addIssue({ code: 'custom', path, message: `Unknown node ${node}` });
      if (ifaces.has(ref)) ctx.addIssue({ code: 'custom', path, message: `Interface ${ref} is used twice` });
      ifaces.add(ref);
    };
    const bridges = new Set<string>();
    t.links.forEach((l, i) => {
      if ('bridge' in l) {
        if (bridges.has(l.bridge)) ctx.addIssue({ code: 'custom', path: ['links', i, 'bridge'], message: `Bridge ${l.bridge} is declared twice` });
        bridges.add(l.bridge);
        l.members.forEach((m, j) => useIface(m, ['links', i, 'members', j]));
      } else {
        useIface(l.a, ['links', i, 'a']);
        useIface(l.b, ['links', i, 'b']);
      }
    });
    for (const ref of Object.keys(t.addresses)) {
      if (!ifaces.has(ref)) ctx.addIssue({ code: 'custom', path: ['addresses', ref], message: `Address on ${ref}, which no link creates` });
    }
    for (const node of Object.keys(t.routes)) {
      if (!nodes.has(node)) ctx.addIssue({ code: 'custom', path: ['routes', node], message: `Unknown node ${node}` });
    }
  });
export type Topology = z.infer<typeof Topology>;

// ---------- Steps (setup and reference solution) ----------

const Arg = z.string().max(4096).refine((a) => !a.includes('\0'), 'Arguments must not contain NUL');

/** A file under /srv/lab/<node>/: one plain name, no path. */
export const LabFileName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, 'File name must be a plain name under /srv/lab/<node>/');

/** Runs argv inside a node through node-shell (capabilities already dropped). */
export const ExecStep = z.strictObject({ node: NodeName, argv: z.array(Arg).min(1) });
/** Writes a file to /srv/lab/<node>/<file> through node-shell. */
export const FileStep = z.strictObject({ node: NodeName, file: LabFileName, content: z.string().max(64 * 1024) });
export const Step = z.union([ExecStep, FileStep]);
export type Step = z.infer<typeof Step>;

/** solution.yaml: the reference solution the harness applies like a learner would. */
export const LabSolution = z.strictObject({
  steps: z.array(Step).min(1, 'A solution needs at least one step'),
  /** Shown to the learner by the Solution button (Vietnamese). */
  explanation: z.string().min(1),
});
export type LabSolution = z.infer<typeof LabSolution>;

// ---------- Checks ----------

const CheckBase = {
  id: CheckId,
  description: z.string().min(1, 'Check description must not be empty'),
  failMessage: z.string().trim().min(1).max(300).optional(),
  weight: z.number().positive().default(1),
  /** One attempt may take this long. */
  timeoutMs: z.number().int().min(100).max(30_000).default(3_000),
  /** Keep retrying a failing check this long (ARCHITECTURE: default 10 s). */
  retryMs: z.number().int().min(0).max(60_000).default(10_000),
};

export const ExecOutputCheck = z
  .strictObject({
    ...CheckBase,
    type: z.literal('exec-output'),
    node: NodeName,
    argv: z.array(Arg).min(1),
    equals: z.string().optional(),
    contains: z.string().min(1).optional(),
    regex: z
      .string()
      .min(1)
      .refine((r) => {
        try {
          new RegExp(r);
          return true;
        } catch {
          return false;
        }
      }, 'Invalid regular expression')
      .optional(),
  })
  .refine((c) => [c.equals, c.contains, c.regex].filter((v) => v !== undefined).length === 1, {
    message: 'exec-output needs exactly one of equals, contains or regex',
  });

export const ReachableCheck = z
  .strictObject({
    ...CheckBase,
    type: z.literal('reachable'),
    from: NodeName,
    to: Target,
    proto: z.enum(['icmp', 'tcp']),
    port: z.number().int().min(1).max(65535).optional(),
    /** tcp: reachable, refused or timeout; icmp: reachable or timeout. */
    expect: z.enum(['reachable', 'refused', 'timeout']),
  })
  .refine((c) => (c.proto === 'tcp') === (c.port !== undefined), { message: 'tcp needs a port; icmp takes none', path: ['port'] })
  .refine((c) => !(c.proto === 'icmp' && c.expect === 'refused'), { message: 'icmp cannot expect refused', path: ['expect'] });

export const DnsAnswerCheck = z.strictObject({
  ...CheckBase,
  type: z.literal('dns-answer'),
  from: NodeName,
  name: DnsName,
  rtype: z.enum(['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'PTR']),
  /** Ask this server instead of the node's resolv.conf. */
  server: LabIP.optional(),
  /** The answer set, compared without order. An empty list expects no answer. */
  expect: z.array(z.string().min(1).max(255)),
});

export const HttpCheck = z
  .strictObject({
    ...CheckBase,
    type: z.literal('http'),
    from: NodeName,
    url: z
      .string()
      .max(2048)
      .refine((u) => {
        try {
          const p = new URL(u);
          const host = p.hostname.replace(/^\[(.*)\]$/, '$1');
          return (
            (p.protocol === 'http:' || p.protocol === 'https:') &&
            p.username === '' &&
            p.password === '' &&
            (isAllowedLabAddress(host) || isLabDnsName(host))
          );
        } catch {
          return false;
        }
      }, 'url must be http(s) to a lab address or lab DNS name, without credentials'),
    status: z.number().int().min(100).max(599).optional(),
    bodyContains: z.string().min(1).optional(),
  })
  .refine((c) => c.status !== undefined || c.bodyContains !== undefined, { message: 'http needs status or bodyContains' });

export const RouteViaCheck = z
  .strictObject({
    ...CheckBase,
    type: z.literal('route-via'),
    from: NodeName,
    to: LabIP,
    via: LabIP.optional(),
    dev: InterfaceName.optional(),
  })
  .refine((c) => c.via !== undefined || c.dev !== undefined, { message: 'route-via needs via or dev' });

export const Check = z.discriminatedUnion('type', [ExecOutputCheck, ReachableCheck, DnsAnswerCheck, HttpCheck, RouteViaCheck]);
export type Check = z.infer<typeof Check>;
export const CHECK_TYPES = ['exec-output', 'reachable', 'dns-answer', 'http', 'route-via'] as const;

/** Nodes a check runs on. */
export function checkNodes(c: Check): string[] {
  return [c.type === 'exec-output' ? c.node : c.from];
}

// ---------- Lab ----------

export const LabKind = z.enum(['guided', 'drill', 'incident']);
export type LabKind = z.infer<typeof LabKind>;

export const Lab = z
  .strictObject({
    id: LabId,
    /** Shown in the UI; Vietnamese, like the lesson. */
    title: z.string().trim().min(1).max(80),
    module: z.number().int().min(0).max(12),
    competencies: z.array(CompetencyId).min(1),
    kind: LabKind,
    level: z.number().int().min(1).max(5),
    minutes: z.number().int().positive(),
    order: z.number().int().positive().optional(),
    env: EnvName,
    learner: z.strictObject({ sysAdmin: z.boolean().default(false) }).default({ sysAdmin: false }),
    objectives: z.array(z.string().min(1)).min(1),
    topology: Topology.optional(),
    setup: z.strictObject({ steps: z.array(Step).default([]) }).default({ steps: [] }),
    checks: z.array(Check).min(1),
    hints: z.array(z.string().min(1)).length(3, 'A lab has exactly 3 hint levels'),
    prerequisites: z.array(LabId).optional(),
  })
  .superRefine((lab, ctx) => {
    if ((lab.env === 'sandbox') !== (lab.topology !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['topology'], message: 'A sandbox lab needs a topology; other envs take none' });
    }
    if (lab.learner.sysAdmin && lab.module !== 2) {
      ctx.addIssue({ code: 'custom', path: ['learner', 'sysAdmin'], message: 'learner.sysAdmin is only allowed in module 2 (D1)' });
    }
    for (const [i, c] of lab.competencies.entries()) {
      if (!c.startsWith(`net.${lab.module}.`)) ctx.addIssue({ code: 'custom', path: ['competencies', i], message: `Competency ${c} is not in module ${lab.module}` });
    }
    const ids = lab.checks.map((c) => c.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['checks'], message: 'Check ids must be unique' });
    if (lab.topology) {
      const nodes = new Set(lab.topology.nodes);
      lab.setup.steps.forEach((s, i) => {
        if (!nodes.has(s.node)) ctx.addIssue({ code: 'custom', path: ['setup', 'steps', i, 'node'], message: `Unknown node ${s.node}` });
      });
      lab.checks.forEach((c, i) => {
        for (const n of checkNodes(c)) {
          if (!nodes.has(n)) ctx.addIssue({ code: 'custom', path: ['checks', i], message: `Check ${c.id} runs on unknown node ${n}` });
        }
      });
    }
  });
export type Lab = z.infer<typeof Lab>;
