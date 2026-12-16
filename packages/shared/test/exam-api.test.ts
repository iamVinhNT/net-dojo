import { describe, expect, it } from 'vitest';
import { cidrRange, incidentIssues, Lab, MockDefinition, MockId, overlappingIncidents, ExamSwitchRequest } from '../src/index.js';

function incident(slot: number, overrides: Record<string, unknown> = {}) {
  const p = `i${slot}-`;
  return Lab.parse({
    id: `${p}dns-cache`,
    title: 'Sự cố',
    module: 5,
    competencies: ['net.5.ttl-cache'],
    kind: 'incident',
    level: 3,
    minutes: 8,
    env: 'sandbox',
    objectives: ['Client phân giải được tên'],
    topology: {
      nodes: [`${p}client`, `${p}dns`, `${p}web`],
      links: [{ bridge: `${p}br`, members: [`${p}client:eth0`, `${p}dns:eth0`, `${p}web:eth0`] }],
      addresses: {
        [`${p}client:eth0`]: [`10.${100 + slot}.0.10/24`],
        [`${p}dns:eth0`]: [`10.${100 + slot}.0.53/24`],
        [`${p}web:eth0`]: [`10.${100 + slot}.0.80/24`],
      },
    },
    checks: [{ id: 'c1', type: 'reachable', description: 'tcp 80', from: `${p}client`, to: `10.${100 + slot}.0.80`, proto: 'tcp', port: 80, expect: 'reachable' }],
    hints: ['một', 'hai', 'ba'],
    ...overrides,
  });
}

const validMock = () => ({
  id: 'net-mock-1',
  title: 'Bộ đề 1',
  minutes: 60,
  passPercent: 70,
  incidents: Array.from({ length: 8 }, (_, i) => ({ lab: `i${i + 1}-x${i}`, weight: 1 })),
});

const paths = (r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) =>
  r.success ? [] : r.error!.issues.map((i) => i.path.join('.'));

describe('MockDefinition', () => {
  it('parses a valid mock', () => {
    expect(MockDefinition.safeParse(validMock()).success).toBe(true);
  });

  it('rejects 7 or 9 incidents, other minutes or pass line, duplicates and a wrong slot prefix', () => {
    const m = validMock();
    expect(paths(MockDefinition.safeParse({ ...m, incidents: m.incidents.slice(0, 7) }))).toContain('incidents');
    expect(paths(MockDefinition.safeParse({ ...m, incidents: [...m.incidents, { lab: 'i9-x', weight: 1 }] }))).toContain('incidents');
    expect(paths(MockDefinition.safeParse({ ...m, minutes: 120 }))).toContain('minutes');
    expect(paths(MockDefinition.safeParse({ ...m, passPercent: 66 }))).toContain('passPercent');
    const dup = validMock();
    dup.incidents[1] = { lab: dup.incidents[0]!.lab, weight: 1 };
    expect(paths(MockDefinition.safeParse(dup))).toContain('incidents');
    const swapped = validMock();
    [swapped.incidents[0], swapped.incidents[1]] = [swapped.incidents[1]!, swapped.incidents[0]!];
    expect(paths(MockDefinition.safeParse(swapped))).toEqual(['incidents.0.lab', 'incidents.1.lab']);
  });

  it('allow-lists ids that reach the API (AC33)', () => {
    expect(MockId.safeParse('../etc').success).toBe(false);
    expect(MockId.safeParse('Net-Mock').success).toBe(false);
    expect(ExamSwitchRequest.safeParse({ lab: 'i1-dns; rm' }).success).toBe(false);
    expect(ExamSwitchRequest.safeParse({ lab: 'i1-dns', extra: 1 }).success).toBe(false);
  });
});

describe('incidentIssues', () => {
  it('accepts an incident that follows the slot rules', () => {
    expect(incidentIssues(3, incident(3))).toEqual([]);
  });

  it('rejects a wrong slot, a module outside 1-10, a non-incident kind and unprefixed nodes or bridges', () => {
    expect(incidentIssues(2, incident(3)).map((i) => i.path)).toEqual([
      'id',
      'topology.nodes.0',
      'topology.nodes.1',
      'topology.nodes.2',
      'topology.links.0.bridge',
    ]);
    expect(incidentIssues(3, incident(3, { module: 11, competencies: ['net.11.docker-nat-rules'] })).map((i) => i.path)).toEqual(['module']);
    expect(incidentIssues(3, incident(3, { module: 0, competencies: ['net.0.debug-flow'] })).map((i) => i.path)).toEqual(['module']);
    expect(incidentIssues(3, incident(3, { kind: 'guided' })).map((i) => i.path)).toEqual(['kind']);
  });
});

describe('overlappingIncidents', () => {
  it('accepts disjoint ranges and reports overlapping ones, IPv4 and IPv6', () => {
    expect(overlappingIncidents([incident(1), incident(2)])).toEqual([]);
    const a = incident(1);
    const b = incident(2, {
      topology: { ...incident(2).topology, addresses: { 'i2-client:eth0': ['10.101.0.200/16'], 'i2-dns:eth0': ['10.102.0.53/24'], 'i2-web:eth0': ['10.102.0.80/24'] } },
    });
    expect(overlappingIncidents([a, b])).toHaveLength(1);
    const v6a = incident(1, { topology: { ...incident(1).topology, addresses: { 'i1-client:eth0': ['2001:db8:1::1/64'] } } });
    const v6b = incident(2, { topology: { ...incident(2).topology, addresses: { 'i2-client:eth0': ['2001:db8:1:0:ffff::1/80'] } } });
    expect(overlappingIncidents([v6a, v6b])).toHaveLength(1);
  });

  it('computes network ranges', () => {
    expect(cidrRange('10.1.2.3/24')).toMatchObject({ v: 4, first: 0x0a010200n, last: 0x0a0102ffn });
    expect(cidrRange('2001:db8::1/127')).toMatchObject({ v: 6, first: 0x20010db8000000000000000000000000n, last: 0x20010db8000000000000000000000001n });
  });
});
