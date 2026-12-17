import { z } from 'zod';
import { LabId, NodeName } from './ids.js';
import type { Lab } from './lab.js';
import { CheckResult } from './labs-api.js';

// Mock incident exam (PRD AC20-AC24, docs/ARCHITECTURE.md "Contracts"). Shapes follow Kube Dojo ce7085b
// exam-api.ts and mock.ts, cut down to one kind of session: a whole mock of 8 incidents in one sandbox.

/** PRD Outcome 3: 60 minutes, 8 incidents, pass at 70%. */
export const MOCK_MINUTES = 60;
export const MOCK_PASS_PERCENT = 70;
export const MOCK_INCIDENTS = 8;
/** AC24: exam v1 takes incidents from modules 1-10 only. */
export const MOCK_MIN_MODULE = 1;
export const MOCK_MAX_MODULE = 10;
export const MOCK_MAX_WEIGHT = 100;

export const EXAM_ERROR_CODES = {
  /** A session is starting or running: submit or abandon it first. */
  EXAM_ACTIVE: 'EXAM_ACTIVE',
  /** No active session (none yet, locked or abandoned). */
  EXAM_NOT_ACTIVE: 'EXAM_NOT_ACTIVE',
  EXAM_MOCK_NOT_FOUND: 'EXAM_MOCK_NOT_FOUND',
  /** The incident is not part of the running session. */
  EXAM_INCIDENT_NOT_FOUND: 'EXAM_INCIDENT_NOT_FOUND',
  /** Another exam action on the sandbox is running. */
  EXAM_BUSY: 'EXAM_BUSY',
} as const;
// EXAM_IN_PROGRESS (hints, solutions, lab Start/Reset and sandbox Delete while a session is starting or
// active, AC22) and EXAM_STATE_UNREADABLE are in ERROR_CODES (api.ts).
export type ExamErrorCode = (typeof EXAM_ERROR_CODES)[keyof typeof EXAM_ERROR_CODES];

/** Also the folder name under labs/mock/. */
export const MockId = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,58}$/, 'Invalid mock ID: lowercase letter first, then lowercase letters, digits or hyphens, 2 to 59 characters');
export type MockId = z.infer<typeof MockId>;

export const MockIncident = z.strictObject({
  lab: LabId,
  weight: z.number().positive('Incident weight must be positive').finite().max(MOCK_MAX_WEIGHT),
});
export type MockIncident = z.infer<typeof MockIncident>;

/** labs/mock/<id>/mock.yaml. The position in `incidents` is the slot: entry N (from 1) uses the prefix `iN-`. */
export const MockDefinition = z
  .strictObject({
    id: MockId,
    title: z.string().trim().min(1).max(80),
    minutes: z.literal(MOCK_MINUTES),
    passPercent: z.literal(MOCK_PASS_PERCENT),
    incidents: z.array(MockIncident).length(MOCK_INCIDENTS, `A mock has exactly ${MOCK_INCIDENTS} incidents`),
  })
  .superRefine((m, ctx) => {
    if (new Set(m.incidents.map((i) => i.lab)).size !== m.incidents.length) {
      ctx.addIssue({ code: 'custom', path: ['incidents'], message: 'Every incident lab must be used once' });
    }
    m.incidents.forEach((inc, i) => {
      if (!inc.lab.startsWith(slotPrefix(i + 1))) {
        ctx.addIssue({ code: 'custom', path: ['incidents', i, 'lab'], message: `Incident ${i + 1} must have an id starting with ${slotPrefix(i + 1)}` });
      }
    });
  });
export type MockDefinition = z.infer<typeof MockDefinition>;

/** `i1-` ... `i8-`: the prefix of the lab id, every node and every bridge of incident `slot`. */
export function slotPrefix(slot: number): string {
  return `i${slot}-`;
}

export interface MockIssue {
  /** Path inside the incident's lab.yaml, or `incidents` for issues between incidents. */
  path: string;
  message: string;
}

/**
 * Rules for the lab of incident `slot` (docs/plans/2026-12-16-phase4-stage-b.md, Architecture decisions):
 * a sandbox lab of kind incident from modules 1-10 whose id, nodes and bridges carry the slot prefix.
 */
export function incidentIssues(slot: number, lab: Lab): MockIssue[] {
  const prefix = slotPrefix(slot);
  const issues: MockIssue[] = [];
  if (!lab.id.startsWith(prefix)) issues.push({ path: 'id', message: `Incident id must start with ${prefix}` });
  if (lab.kind !== 'incident') issues.push({ path: 'kind', message: 'An exam incident must have kind: incident' });
  if (lab.module < MOCK_MIN_MODULE || lab.module > MOCK_MAX_MODULE) {
    issues.push({ path: 'module', message: `An exam incident must come from modules ${MOCK_MIN_MODULE}-${MOCK_MAX_MODULE}` });
  }
  if (lab.env !== 'sandbox' || lab.topology === undefined) {
    issues.push({ path: 'env', message: 'An exam incident runs in the network sandbox' });
    return issues;
  }
  lab.topology.nodes.forEach((n, i) => {
    if (!n.startsWith(prefix)) issues.push({ path: `topology.nodes.${i}`, message: `Node ${n} must start with ${prefix}` });
  });
  lab.topology.links.forEach((l, i) => {
    if ('bridge' in l && !l.bridge.startsWith(prefix)) {
      issues.push({ path: `topology.links.${i}.bridge`, message: `Bridge ${l.bridge} must start with ${prefix}` });
    }
  });
  return issues;
}

/** Pairs of incidents whose topology addresses share a network (AC20: each incident has its own range). */
export function overlappingIncidents(labs: Lab[]): MockIssue[] {
  const nets = labs.map((lab) =>
    Object.values(lab.topology?.addresses ?? {})
      .flat()
      .map(cidrRange)
      .filter((r): r is CidrRange => r !== undefined),
  );
  const issues: MockIssue[] = [];
  for (let a = 0; a < labs.length; a++) {
    for (let b = a + 1; b < labs.length; b++) {
      const clash = nets[a]!.find((x) => nets[b]!.some((y) => x.v === y.v && x.first <= y.last && y.first <= x.last));
      if (clash) {
        issues.push({ path: 'incidents', message: `Incidents ${labs[a]!.id} and ${labs[b]!.id} use overlapping addresses (${clash.cidr})` });
      }
    }
  }
  return issues;
}

interface CidrRange {
  cidr: string;
  v: 4 | 6;
  first: bigint;
  last: bigint;
}

/** Network range of an `<ip>/<prefix>` the lab schema already accepted. */
export function cidrRange(cidr: string): CidrRange | undefined {
  const [ip, len] = cidr.split('/');
  if (ip === undefined || len === undefined) return undefined;
  let v: 4 | 6;
  let n: bigint;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    v = 4;
    n = ip.split('.').reduce((acc, p) => acc * 256n + BigInt(p), 0n);
  } else {
    let host: string;
    try {
      host = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    } catch {
      return undefined;
    }
    const [head = '', tail = ''] = host.split('::');
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    const groups = host.includes('::') ? [...h, ...Array<string>(8 - h.length - t.length).fill('0'), ...t] : h;
    if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return undefined;
    v = 6;
    n = groups.reduce((acc, g) => acc * 65536n + BigInt(`0x${g}`), 0n);
  }
  const hostBits = BigInt((v === 4 ? 32 : 128) - Number(len));
  const size = 1n << hostBits;
  const first = (n / size) * size;
  return { cidr, v, first, last: first + size - 1n };
}

// ---------- HTTP contract ----------

export const MockSummary = z.strictObject({
  id: MockId,
  title: z.string(),
  minutes: z.number().int().positive(),
  passPercent: z.number(),
  incidents: z.array(z.strictObject({ slot: z.number().int().min(1), lab: LabId, title: z.string(), module: z.number().int(), weight: z.number() })),
});
export type MockSummary = z.infer<typeof MockSummary>;
export const MocksResponse = z.array(MockSummary);

export const ExamStartRequest = z.strictObject({ mock: MockId });
export const ExamSwitchRequest = z.strictObject({ lab: LabId });
export const ExamEmptyRequest = z.strictObject({});

const IsoTime = z.iso.datetime();
const Percent = z.number().min(0).max(100);

/** A Start builds 8 topologies in the background; the session exists once setup is done. */
export const ExamStarting = z.strictObject({
  mock: MockId,
  state: z.enum(['running', 'failed']),
  done: z.number().int().min(0),
  total: z.number().int().min(1),
  /** Why the last Start failed; already redacted. */
  error: z.string().optional(),
});
export type ExamStarting = z.infer<typeof ExamStarting>;

export const ExamIncidentResult = z.strictObject({
  slot: z.number().int().min(1).max(MOCK_INCIDENTS),
  lab: LabId,
  title: z.string(),
  module: z.number().int(),
  weight: z.number(),
  /** Share of the incident's non-guard check weight that passed; 0 when a guard check (`atStart: pass`) failed. */
  score: Percent,
  passed: z.boolean(),
  /** A guard check (`atStart: pass`) failed: the fix broke something that worked. Absent in results graded before 2026-12-17. */
  guardBroken: z.boolean().optional(),
  /** AC23: every check of the final grading; a check that could not run has `error` and counts as failed. */
  checks: z.array(CheckResult),
});
export type ExamIncidentResult = z.infer<typeof ExamIncidentResult>;

export const ExamResult = z.strictObject({
  mock: MockId,
  /** Why the session locked: submitted, or the time ran out (AC21). */
  reason: z.enum(['submit', 'time']),
  startedAt: IsoTime,
  finishedAt: IsoTime,
  /** Weighted over incident weights, two decimals. */
  score: Percent,
  passPercent: z.number(),
  pass: z.boolean(),
  incidents: z.array(ExamIncidentResult),
});
export type ExamResult = z.infer<typeof ExamResult>;

export const ExamSessionIncident = z.strictObject({
  slot: z.number().int().min(1).max(MOCK_INCIDENTS),
  lab: LabId,
  title: z.string(),
  module: z.number().int(),
  weight: z.number(),
  objectives: z.array(z.string()),
  /** lesson.md of the incident: symptoms and method, never the planted fault. */
  brief: z.string(),
  nodes: z.array(NodeName),
  /** Last Check of this incident during the session; null before the first one. */
  lastCheck: z.strictObject({ at: IsoTime, checks: z.array(CheckResult) }).nullable(),
});
export type ExamSessionIncident = z.infer<typeof ExamSessionIncident>;

export const ExamSessionView = z.strictObject({
  id: z.string(),
  mock: MockId,
  title: z.string(),
  startedAt: IsoTime,
  /** AC21: the server owns the clock; the web counts down from this. */
  deadlineAt: IsoTime,
  remainingSeconds: z.number().int().min(0),
  /** `locked`: submitted or out of time, and graded. An abandoned session is gone (`session: null`). */
  status: z.enum(['active', 'locked']),
  /** Incident whose nodes Terminal and Topology serve. */
  current: LabId,
  incidents: z.array(ExamSessionIncident),
  /** Set once the session is locked and graded. */
  result: ExamResult.nullable(),
});
export type ExamSessionView = z.infer<typeof ExamSessionView>;

/**
 * `GET /api/exam/session`, and the response of `start` (202), `switch`, `submit` and `abandon`.
 * `session` is the active or locked session (null before the first one and after abandon);
 * `starting` is the Start in progress or the last failed one, until the next Start.
 */
export const ExamSessionResponse = z.strictObject({
  session: ExamSessionView.nullable(),
  starting: ExamStarting.nullable(),
});
export type ExamSessionResponse = z.infer<typeof ExamSessionResponse>;

/** Check of the current incident during the session: per-check results, nothing saved to progress. */
export const ExamCheckResponse = z.strictObject({
  lab: LabId,
  checkedAt: IsoTime,
  checks: z.array(CheckResult),
});
export type ExamCheckResponse = z.infer<typeof ExamCheckResponse>;

export const ExamResultsResponse = z.strictObject({
  /** Graded sessions, newest first. */
  results: z.array(ExamResult),
});
export type ExamResultsResponse = z.infer<typeof ExamResultsResponse>;
