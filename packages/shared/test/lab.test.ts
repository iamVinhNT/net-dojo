/* eslint-disable @typescript-eslint/no-explicit-any -- the mutators feed deliberately invalid shapes */
import { describe, it, expect } from 'vitest';
import { Lab, LabSolution, LabCidr, Topology, isAllowedLabAddress, isLabDnsName, Curriculum, CHECK_TYPES, ENV_CHECK_TYPES } from '../src/index.js';

const validLab = () => ({
  id: 'm01-gateway',
  title: 'Gateway mặc định',
  module: 1,
  competencies: ['net.1.gateway'],
  kind: 'guided',
  level: 1,
  minutes: 15,
  env: 'sandbox',
  objectives: ['Client tới được server qua router'],
  topology: {
    nodes: ['client', 'router', 'server'],
    links: [
      { a: 'client:eth0', b: 'router:eth0' },
      { bridge: 'br-lan', members: ['router:eth1', 'server:eth0'] },
    ],
    addresses: {
      'client:eth0': ['10.10.1.10/24'],
      'router:eth0': ['10.10.1.1/24'],
      'router:eth1': ['10.10.2.1/24', '2001:db8:2::1/64'],
      'server:eth0': ['10.10.2.20/24'],
    },
    routes: { server: [{ to: 'default', via: '10.10.2.1' }] },
  },
  setup: { steps: [{ node: 'router', argv: ['sysctl', '-w', 'net.ipv4.ip_forward=0'] }] },
  checks: [
    { id: 'c1', type: 'reachable', description: 'tcp 80', from: 'client', to: '10.10.2.20', proto: 'tcp', port: 80, expect: 'reachable' },
    { id: 'c2', type: 'route-via', description: 'via router', from: 'client', to: '10.10.2.20', via: '10.10.1.1' },
    { id: 'c3', type: 'dns-answer', description: 'dns', from: 'client', name: 'web.lab.test', rtype: 'A', expect: ['10.10.2.20'] },
    { id: 'c4', type: 'http', description: 'http', from: 'client', url: 'http://web.lab.test/', status: 200 },
    { id: 'c5', type: 'exec-output', description: 'fwd', node: 'router', argv: ['sysctl', '-n', 'net.ipv4.ip_forward'], equals: '1' },
  ],
  hints: ['một', 'hai', 'ba'],
});

function issues(input: unknown): string[] {
  const r = Lab.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

function withLab(mut: (l: ReturnType<typeof validLab>) => void) {
  const l = validLab();
  mut(l);
  return l;
}

describe('Lab schema', () => {
  it('parses a valid lab and fills defaults', () => {
    const lab = Lab.parse(validLab());
    expect(lab.checks[0]).toMatchObject({ timeoutMs: 3000, retryMs: 10000, weight: 1 });
    expect(CHECK_TYPES).toHaveLength(6); // resource added in stage C (AC12)
  });

  it.each([
    ['an unknown check type', (l: any) => (l.checks[0] = { ...l.checks[0], type: 'shell' }), 'checks.0'],
    ['an address outside the lab ranges', (l: any) => (l.topology.addresses['client:eth0'] = ['192.168.1.10/24']), 'topology.addresses.client:eth0.0'],
    ['a public IPv6 address', (l: any) => (l.topology.addresses['client:eth0'] = ['2001:4860::1/64']), 'topology.addresses.client:eth0.0'],
    ['a sw- node', (l: any) => l.topology.nodes.push('sw-lan'), 'topology.nodes.3'],
    ['a reserved bridge name', (l: any) => (l.topology.links[1].bridge = 'eth0'), 'topology.links.1'],
    ['a link to an unknown node', (l: any) => l.topology.links.push({ a: 'ghost:eth0', b: 'client:eth1' }), 'topology.links.2.a'],
    ['an interface used twice', (l: any) => l.topology.links.push({ a: 'client:eth0', b: 'server:eth1' }), 'topology.links.2.a'],
    ['an address on an interface no link creates', (l: any) => (l.topology.addresses['client:eth9'] = ['10.1.1.1/24']), 'topology.addresses.client:eth9'],
    ['a setup step on an unknown node', (l: any) => (l.setup.steps[0].node = 'ghost'), 'setup.steps.0.node'],
    ['a check on an unknown node', (l: any) => (l.checks[4].node = 'ghost'), 'checks.4'],
    ['duplicate check ids', (l: any) => (l.checks[1].id = 'c1'), 'checks'],
    ['two hints', (l: any) => l.hints.pop(), 'hints'],
    ['a competency of another module', (l: any) => (l.competencies = ['net.2.veth']), 'competencies.0'],
    ['icmp with a port', (l: any) => Object.assign(l.checks[0], { proto: 'icmp' }), 'checks.0.port'],
    ['an http url with credentials', (l: any) => (l.checks[3].url = 'http://u:p@web.lab.test/'), 'checks.3.url'],
    ['a file url', (l: any) => (l.checks[3].url = 'file:///etc/passwd'), 'checks.3.url'],
    ['exec-output with two matchers', (l: any) => (l.checks[4].contains = '1'), 'checks.4'],
    ['a bad regex', (l: any) => { delete l.checks[4].equals; l.checks[4].regex = '('; }, 'checks.4.regex'],
    ['a sandbox lab without topology', (l: any) => delete l.topology, 'topology'],
    ['a DNS name starting with a hyphen', (l: any) => (l.checks[2].name = '-x.test'), 'checks.2.name'],
    ['a public IP as a reachable target', (l: any) => (l.checks[0].to = '8.8.8.8'), 'checks.0.to'],
    ['a LAN IP as a reachable target', (l: any) => (l.checks[0].to = '192.168.1.1'), 'checks.0.to'],
    ['a dotted number as a DNS name', (l: any) => (l.checks[2].name = '1.1.1.1'), 'checks.2.name'],
    ['a public IP in an http url', (l: any) => (l.checks[3].url = 'http://8.8.8.8/'), 'checks.3.url'],
    ['a public name in an http url', (l: any) => (l.checks[3].url = 'https://example.com/'), 'checks.3.url'],
    ['an uppercase interface in a link', (l: any) => (l.topology.links[0].a = 'client:Eth0'), 'topology.links.0'],
    ['an uppercase bridge member', (l: any) => (l.topology.links[1].members[0] = 'Router:eth1'), 'topology.links.1'],
    ['a /0 prefix', (l: any) => (l.topology.addresses['client:eth0'] = ['10.1.1.1/0']), 'topology.addresses.client:eth0.0'],
    ['a zero-padded prefix', (l: any) => (l.topology.addresses['client:eth0'] = ['10.1.1.1/024']), 'topology.addresses.client:eth0.0'],
  ])('rejects %s and names the field', (_what, mut, path) => {
    const found = issues(withLab(mut as (l: ReturnType<typeof validLab>) => void));
    expect(found.length, 'expected an issue').toBeGreaterThan(0);
    expect(found.some((f) => f.startsWith(path)), found.join('\n')).toBe(true);
  });

  it.each([
    { module: 1, learner: { sysAdmin: true } },
    { module: 2, competencies: ['net.2.veth'], learner: { sysAdmin: true } },
    { module: 2, competencies: ['net.2.veth'], learner: { sysAdmin: false } },
  ])('rejects the removed learner field with a clear error', (overrides) => {
    const r = Lab.safeParse({ ...validLab(), ...overrides });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.some((i) => i.message.includes('learner'))).toBe(true);
    }
  });

  it('accepts optional atStart: "pass" on checks and rejects other values (AC10)', () => {
    const withAtStart = withLab((l) => {
      (l.checks[0] as any).atStart = 'pass';
    });
    const parsed = Lab.parse(withAtStart);
    expect(parsed.checks[0]?.atStart).toBe('pass');
    expect(parsed.checks[1]?.atStart).toBeUndefined();

    const invalid = withLab((l) => {
      (l.checks[0] as any).atStart = 'fail';
    });
    expect(Lab.safeParse(invalid).success).toBe(false);
  });
});

describe('isAllowedLabAddress', () => {
  it.each(['10.0.0.1', '10.255.255.255', '192.0.2.53', '198.51.100.7', '203.0.113.1', '2001:db8::1', '2001:DB8:0::5'])('allows %s', (ip) => {
    expect(isAllowedLabAddress(ip)).toBe(true);
  });
  it.each(['11.0.0.1', '192.168.1.1', '172.16.0.1', '127.0.0.1', '192.0.3.1', '2001:db9::1', 'fe80::1', '10.0.0.256', '010.0.0.1', 'x'])('refuses %s', (ip) => {
    expect(isAllowedLabAddress(ip)).toBe(false);
  });
});

describe('LabCidr and lab DNS names', () => {
  it.each(['10.0.0.0/8', '10.1.2.3/24', '192.0.2.10/24', '192.0.2.10/32', '2001:db8::1/64', '2001:db8::/32'])('accepts %s', (c) => {
    expect(LabCidr.safeParse(c).success).toBe(true);
  });
  it.each(['10.0.0.0/7', '192.0.2.10/16', '2001:db8::/16', '10.1.1.1/33', '2001:db8::1/129', '10.1.1.1', '10.1.1.1/24/1'])('refuses %s', (c) => {
    expect(LabCidr.safeParse(c).success).toBe(false);
  });
  it.each(['web.lab.test', 'ns1.corp.internal', 'a.example', 'router.home.arpa', '20.2.10.10.in-addr.arpa'])('allows the name %s', (n) => {
    expect(isLabDnsName(n)).toBe(true);
  });
  it.each(['example.com', 'google.com', 'web', '1.1.1.1', 'Web.lab.test', 'web.lab.test.', '-a.test'])('refuses the name %s', (n) => {
    expect(isLabDnsName(n)).toBe(false);
  });
  it('accepts an http check to a bracketed lab IPv6 address', () => {
    const lab = Lab.parse(validLab());
    const http = { ...lab.checks[3]!, url: 'http://[2001:db8:2::1]:8080/' };
    expect(Lab.safeParse({ ...validLab(), checks: [http] }).success).toBe(true);
  });
});

describe('Topology and solution', () => {
  it('needs via or dev on a route', () => {
    expect(Topology.safeParse({ nodes: ['a'], routes: { a: [{ to: 'default' }] } }).success).toBe(false);
  });
  it('refuses a solution file name with a path', () => {
    expect(LabSolution.safeParse({ explanation: 'x', steps: [{ node: 'a', file: '../etc/x', content: '' }] }).success).toBe(false);
    expect(LabSolution.safeParse({ explanation: 'x', steps: [{ node: 'a', file: 'nginx.conf', content: '' }] }).success).toBe(true);
  });
});

describe('Curriculum', () => {
  const modules = Array.from({ length: 13 }, (_, i) => ({ id: i, title: `M${i}`, competencies: [{ id: `net.${i}.basics`, title: 'x' }] }));
  it('accepts 13 modules in order', () => {
    expect(Curriculum.safeParse({ modules }).success).toBe(true);
  });
  it('refuses a competency of another module and a missing module', () => {
    const bad = structuredClone(modules);
    bad[3]!.competencies[0]!.id = 'net.4.x';
    expect(Curriculum.safeParse({ modules: bad }).success).toBe(false);
    expect(Curriculum.safeParse({ modules: modules.slice(1) }).success).toBe(false);
  });
});

// ---------- Stage C: env dind and k8s (spec NETDOJO-SPC-003 AC11, AC12, AC13) ----------

const dindLab = () => ({
  id: 'm11-bridge',
  title: 'Bridge mặc định',
  module: 11,
  competencies: ['net.11.docker-bridge-ports'],
  kind: 'guided',
  level: 1,
  minutes: 15,
  env: 'dind',
  objectives: ['Publish port 8080'],
  setup: { steps: [{ node: 'dind', argv: ['docker', 'run', '-d', '--name', 'web', 'nginx:1.30.9-alpine'] }] },
  checks: [{ id: 'c1', type: 'exec-output', description: 'port', node: 'dind', argv: ['docker', 'port', 'web'], contains: '8080' }],
  hints: ['một', 'hai', 'ba'],
});

const k8sLab = () => ({
  id: 'm12-service',
  title: 'Service và kube-proxy',
  module: 12,
  competencies: ['net.12.service-kube-proxy'],
  kind: 'guided',
  level: 2,
  minutes: 20,
  env: 'k8s',
  namespaces: ['lab-svc'],
  objectives: ['Tạo Service'],
  setup: { steps: [{ node: 'workstation', argv: ['kubectl', '-n', 'lab-svc', 'create', 'deployment', 'web', '--image=nginx:1.30.9-alpine'] }] },
  checks: [
    { id: 'svc', type: 'resource', description: 'svc', resource: { kind: 'Service', name: 'web', namespace: 'lab-svc' }, exists: true },
    { id: 'port', type: 'resource', description: 'port', resource: { kind: 'Service', name: 'web', namespace: 'lab-svc' }, jsonpath: '{.spec.ports[0].port}', equals: 80 },
    { id: 'ep', type: 'exec-output', description: 'ep', node: 'workstation', argv: ['kubectl', '-n', 'lab-svc', 'get', 'endpointslices'], contains: 'web' },
  ],
  hints: ['một', 'hai', 'ba'],
});

describe('Lab env dind and k8s (C-D1, C-D2)', () => {
  it('accepts a valid dind lab and a valid k8s lab', () => {
    expect(issues(dindLab())).toEqual([]);
    expect(issues(k8sLab())).toEqual([]);
  });

  it('lists resource among the check types, allowed only in k8s', () => {
    expect(CHECK_TYPES).toContain('resource');
    expect(ENV_CHECK_TYPES.k8s).toContain('resource');
    expect(ENV_CHECK_TYPES.dind).not.toContain('resource');
    expect(ENV_CHECK_TYPES.sandbox).not.toContain('resource');
  });

  it('rejects a target of another env, in setup and in checks', () => {
    const a = dindLab();
    a.setup.steps[0]!.node = 'workstation';
    expect(issues(a)).toEqual([expect.stringContaining('setup.steps.0.node: Target workstation is not valid in env dind')]);
    const b = k8sLab();
    (b.checks[2] as any).node = 'dind';
    expect(issues(b).join('\n')).toContain('runs on dind, not a target of env k8s');
  });

  it('rejects probe check types outside the sandbox and resource outside k8s', () => {
    const a = dindLab() as any;
    a.checks.push({ id: 'c2', type: 'reachable', description: 'r', from: 'dind', to: '10.1.1.1', proto: 'icmp', expect: 'reachable' });
    expect(issues(a).join('\n')).toContain('Check type reachable is not allowed in env dind');
    const b = dindLab() as any;
    b.checks.push({ id: 'c2', type: 'resource', description: 'r', resource: { kind: 'Pod' }, exists: true });
    expect(issues(b).join('\n')).toContain('Check type resource is not allowed in env dind');
    const c = validLab() as any;
    c.checks.push({ id: 'c9', type: 'resource', description: 'r', resource: { kind: 'Pod' }, exists: true });
    expect(issues(c).join('\n')).toContain('Check type resource is not allowed in env sandbox');
  });

  it('requires namespaces in k8s labs only, each lab-<name> and unique', () => {
    const a = k8sLab() as any;
    delete a.namespaces;
    expect(issues(a).join('\n')).toContain('A k8s lab needs namespaces');
    const b = dindLab() as any;
    b.namespaces = ['lab-x'];
    expect(issues(b).join('\n')).toContain('other envs take none');
    for (const bad of ['default', 'kube-system', 'lab-', 'lab-UP', 'x-lab-a']) {
      const c = k8sLab() as any;
      c.namespaces = [bad];
      expect(issues(c).join('\n')).toMatch(/namespaces\.0/);
    }
    const d = k8sLab() as any;
    d.namespaces = ['lab-svc', 'lab-svc'];
    expect(issues(d).join('\n')).toContain('Namespaces must be unique');
  });

  it('rejects a resource check on a namespace the lab does not own', () => {
    const a = k8sLab() as any;
    a.checks[0].resource.namespace = 'lab-other';
    expect(issues(a).join('\n')).toContain("A Service check must name one of the lab's namespaces");
  });

  it('requires a lab namespace for namespaced kinds and none for cluster-scoped kinds', () => {
    const cases: Array<[Record<string, unknown>, string | null]> = [
      [{ kind: 'Secret', name: 'x' }, "A Secret check must name one of the lab's namespaces"],
      [{ kind: 'Namespace', name: 'kube-system' }, "A Namespace check must name one of the lab's namespaces"],
      [{ kind: 'Namespace', name: 'lab-svc' }, null],
      [{ kind: 'Node', namespace: 'lab-svc' }, 'Node has no namespace'],
      [{ kind: 'Node' }, null],
    ];
    for (const [resource, msg] of cases) {
      const lab = k8sLab() as any;
      lab.checks = [{ id: 'r', type: 'resource', description: 'r', resource, exists: true }];
      if (msg === null) expect(issues(lab)).toEqual([]);
      else expect(issues(lab).join('\n')).toContain(msg);
    }
  });

  it('rejects malformed resource checks (Kube Dojo rules)', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ resource: { kind: 'Pod', namespace: 'lab-svc' } }, 'exactly one assertion'],
      [{ resource: { kind: 'Pod', namespace: 'lab-svc' }, exists: true, absent: true }, 'exactly one assertion'],
      [{ resource: { kind: 'Pod', name: 'a', namespace: 'lab-svc' }, equals: 1 }, 'requires "jsonpath"'],
      [{ resource: { kind: 'Pod', namespace: 'lab-svc', selector: { app: 'web' } }, jsonpath: '{.x}', exists: true }, 'only count items'],
      [{ resource: { kind: 'Pod', namespace: 'lab-svc', selector: { app: 'web' } }, jsonpath: '{.items[?(@.a)]}', equals: 1 }, 'filter expression'],
      [{ resource: { kind: 'Pod', name: 'a', namespace: 'lab-svc' }, jsonpath: '{.x}', matches: '(' }, 'Invalid regular expression'],
      [{ resource: { kind: '9Pod' }, exists: true }, 'Invalid resource kind'],
      [{ resource: { kind: 'Pod', name: 'a', namespace: 'lab-svc', selector: { app: 'web' } }, exists: true }, 'must not set both'],
    ];
    for (const [extra, msg] of cases) {
      const lab = k8sLab() as any;
      lab.checks = [{ id: 'r', type: 'resource', description: 'r', ...extra }];
      expect(issues(lab).join('\n'), msg).toContain(msg);
    }
  });
});
