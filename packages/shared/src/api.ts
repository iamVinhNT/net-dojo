import { z } from 'zod';
import { EnvName } from './ids.js';

/** Every error code the API may return (docs/ARCHITECTURE.md "Contracts", plus the guard codes copied from Kube Dojo). */
export const ERROR_CODES = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  BAD_REQUEST: 'BAD_REQUEST',
  FORBIDDEN_HOST: 'FORBIDDEN_HOST',
  FORBIDDEN_ORIGIN: 'FORBIDDEN_ORIGIN',
  FORBIDDEN_CROSS_SITE: 'FORBIDDEN_CROSS_SITE',
  INVALID_CONTENT_TYPE: 'INVALID_CONTENT_TYPE',
  NOT_FOUND: 'NOT_FOUND',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  EXAM_IN_PROGRESS: 'EXAM_IN_PROGRESS',
  ENV_NOT_READY: 'ENV_NOT_READY',
  DOCKER_UNAVAILABLE: 'DOCKER_UNAVAILABLE',
  EXAM_STATE_UNREADABLE: 'EXAM_STATE_UNREADABLE',
  PROGRESS_STATE_UNREADABLE: 'PROGRESS_STATE_UNREADABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  /** A job for this env is already running; the body names it (C-D5). */
  JOB_RUNNING: 'JOB_RUNNING',
  /** A pinned binary (kind, kubectl, ttyd) did not match its sha256. */
  TOOL_CHECKSUM_MISMATCH: 'TOOL_CHECKSUM_MISMATCH',
  /** A pinned image could not be loaded into dind or the kind nodes. */
  IMAGE_PRELOAD_FAILED: 'IMAGE_PRELOAD_FAILED',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const JobId = z.uuid();
export type JobId = z.infer<typeof JobId>;

export const ApiErrorDetail = z.strictObject({
  code: z.string().min(1, 'Error code must not be empty'),
  message: z.string().min(1, 'Error message must not be empty'),
  /** Set with `JOB_RUNNING`: the job that is already running (C-D5). */
  jobId: JobId.optional(),
});
export type ApiErrorDetail = z.infer<typeof ApiErrorDetail>;

export const ApiError = z.strictObject({
  error: ApiErrorDetail,
});
export type ApiError = z.infer<typeof ApiError>;

export const HealthResponse = z.strictObject({
  ok: z.literal(true),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** State of one learning environment (`GET /api/env`). `creating` and `error` are used by dind and k8s. */
export const EnvState = z.strictObject({
  state: z.enum(['running', 'stopped', 'absent', 'creating', 'error']),
  imageTag: z.string().nullable(),
  startedAt: z.string().nullable(),
  /** The job creating this env, while `creating` (and after it failed). */
  jobId: z.uuid().optional(),
  /** What went wrong and what to do, when `error`. */
  error: z.string().min(1).max(2000).optional(),
});
export type EnvState = z.infer<typeof EnvState>;

export const EnvStatusResponse = z.strictObject({
  sandbox: EnvState,
  dind: EnvState,
  k8s: EnvState,
});
export type EnvStatusResponse = z.infer<typeof EnvStatusResponse>;

export const DeleteEnvResponse = z.strictObject({ ok: z.literal(true), env: EnvName });
export type DeleteEnvResponse = z.infer<typeof DeleteEnvResponse>;

// ---------- Jobs (C-D5, copied from Kube Dojo ce7085b) ----------

export const JobEventKind = z.enum(['line', 'status', 'done', 'error']);
export type JobEventKind = z.infer<typeof JobEventKind>;

/** One server-sent event of a job stream (`GET /api/jobs/:id/events`). */
export const JobEvent = z.strictObject({
  jobId: z.string().min(1, 'jobId must not be empty'),
  seq: z.number().int().nonnegative('seq must be a non-negative integer'),
  kind: JobEventKind,
  text: z.string(),
});
export type JobEvent = z.infer<typeof JobEvent>;

export const JobStateName = z.enum(['running', 'succeeded', 'failed']);
export type JobStateName = z.infer<typeof JobStateName>;

export const JobSummary = z.strictObject({
  id: JobId,
  kind: z.string().min(1),
  label: z.string().min(1),
  state: JobStateName,
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
  error: z.string().optional(),
});
export type JobSummary = z.infer<typeof JobSummary>;

/** `POST /api/env/k8s`: 202 with the new job; 409 `JOB_RUNNING` carries the running one in `error.jobId`. */
export const CreateEnvResponse = z.strictObject({ jobId: JobId });
export type CreateEnvResponse = z.infer<typeof CreateEnvResponse>;

// ---------- Kind node views (AC16, D3: read-only, fixed argv) ----------

/** The real cluster is net-dojo-k8s; integration tests use net-dojo-test-k8s-<run>. */
export const KIND_CLUSTER_NAME = 'net-dojo-k8s';
export const KindClusterName = z.string().regex(/^net-dojo-(k8s|test-k8s-[a-z0-9]{1,12})$/, 'Invalid cluster name');
export const KindNodeName = z
  .string()
  .regex(/^net-dojo-(k8s|test-k8s-[a-z0-9]{1,12})-(control-plane|worker[0-9]{0,2})$/, 'Invalid kind node name');
export type KindNodeName = z.infer<typeof KindNodeName>;

/** Each view maps to one fixed argv on the node (docs/ARCHITECTURE.md "Terminal"). */
export const KindNodeView = z.enum(['nft-ruleset', 'iptables-save', 'ip-route', 'conntrack']);
export type KindNodeView = z.infer<typeof KindNodeView>;

/** Output above this is cut and `truncated` is set. */
export const NODE_VIEW_MAX_BYTES = 256 * 1024;

export const KindNodesResponse = z.strictObject({ nodes: z.array(KindNodeName) });
export type KindNodesResponse = z.infer<typeof KindNodesResponse>;

export const NodeViewResponse = z.strictObject({
  node: KindNodeName,
  view: KindNodeView,
  output: z.string(),
  truncated: z.boolean(),
});
export type NodeViewResponse = z.infer<typeof NodeViewResponse>;
