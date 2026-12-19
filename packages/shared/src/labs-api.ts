import { z } from 'zod';
import { EnvName, LabId, NodeName } from './ids.js';
import { CompetencyId, LabKind, Topology } from './lab.js';

// HTTP contract of the lab routes (docs/ARCHITECTURE.md "Contracts"). Shapes follow Kube Dojo
// ce7085b labs-api.ts without the Kubernetes version.

export const LAB_ERROR_CODES = {
  LAB_NOT_FOUND: 'LAB_NOT_FOUND',
  LAB_NOT_STARTED: 'LAB_NOT_STARTED',
  LAB_BUSY: 'LAB_BUSY',
  INVALID_HINT_LEVEL: 'INVALID_HINT_LEVEL',
  LAB_SETUP_FAILED: 'LAB_SETUP_FAILED',
  LAB_CHECK_INFRA_ERROR: 'LAB_CHECK_INFRA_ERROR',
  /** The lab files failed validation when the API started; see the API log. */
  LAB_CATALOG_INVALID: 'LAB_CATALOG_INVALID',
} as const;
export type LabErrorCode = (typeof LAB_ERROR_CODES)[keyof typeof LAB_ERROR_CODES];

export const CheckResult = z.strictObject({
  id: z.string(),
  passed: z.boolean(),
  weight: z.number(),
  /** The check's description from lab.yaml; absent in results saved before it was added. */
  description: z.string().optional(),
  /** What was expected and what was seen, already redacted. */
  message: z.string(),
  /** The check could not run (sandbox gone, timeout of the runner); not a learner failure. */
  error: z.boolean().optional(),
});
export type CheckResult = z.infer<typeof CheckResult>;

export const LabAttempt = z.strictObject({
  started: z.boolean(),
  startedAt: z.iso.datetime().optional(),
  hintLevel: z.number().int().min(0).max(3),
  solutionShown: z.boolean(),
  passed: z.boolean(),
  lastResult: z.array(CheckResult).optional(),
});
export type LabAttempt = z.infer<typeof LabAttempt>;

export const LabSummary = z.strictObject({
  id: LabId,
  title: z.string(),
  module: z.number().int().min(0).max(12),
  // Optional in schema so pre-AC10 web fixtures/clients keep parsing while the API always sends lab.env.
  env: EnvName.optional(),
  kind: LabKind,
  level: z.number().int().min(1).max(5),
  minutes: z.number().int().positive(),
  order: z.number().int().positive().optional(),
  competencies: z.array(CompetencyId),
  passed: z.boolean(),
  assisted: z.boolean(),
});
export type LabSummary = z.infer<typeof LabSummary>;
export const LabListResponse = z.array(LabSummary);

export const LabDetailResponse = z.strictObject({
  ...LabSummary.shape,
  objectives: z.array(z.string()),
  /** lesson.md, Markdown; the web renders it sanitized. */
  lesson: z.string(),
  nodes: z.array(NodeName),
  checks: z.array(z.strictObject({ id: z.string(), description: z.string(), weight: z.number() })),
  attempt: LabAttempt,
});
export type LabDetailResponse = z.infer<typeof LabDetailResponse>;

export const LabStartResponse = z.strictObject({ attempt: LabAttempt });
export const LabCheckResponse = z.strictObject({
  allPassed: z.boolean(),
  checks: z.array(CheckResult),
  attempt: LabAttempt,
  progressSaved: z.boolean(),
});
export type LabCheckResponse = z.infer<typeof LabCheckResponse>;
export const LabHintResponse = z.strictObject({ level: z.number().int().min(1).max(3), hint: z.string(), attempt: LabAttempt });
export const LabSolutionResponse = z.strictObject({ explanation: z.string(), attempt: LabAttempt });
export const LabResetResponse = z.strictObject({ attempt: LabAttempt });

export const LabIdParam = z.strictObject({ id: LabId });
export const LabHintParam = z.strictObject({ id: LabId, level: z.coerce.number().int().min(1).max(3) });

/** GET /api/labs/:id/topology: the declared topology plus what `ip -j` reports on every node. */
export const NodeState = z.strictObject({
  node: NodeName,
  interfaces: z.array(
    z.strictObject({ name: z.string(), up: z.boolean(), addresses: z.array(z.string()) }),
  ),
  routes: z.array(z.strictObject({ to: z.string(), via: z.string().optional(), dev: z.string().optional() })),
});
export type NodeState = z.infer<typeof NodeState>;
export const TopologyResponse = z.strictObject({
  declared: Topology,
  live: z.array(NodeState),
  readAt: z.iso.datetime(),
});
export type TopologyResponse = z.infer<typeof TopologyResponse>;
