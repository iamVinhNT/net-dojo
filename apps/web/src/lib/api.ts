import { z } from 'zod';
import {
  ApiError,
  CreateEnvResponse,
  DeleteEnvResponse,
  EnvName,
  EnvStatusResponse,
  ExamCheckResponse,
  ExamResultsResponse,
  ExamSessionResponse,
  HealthResponse,
  JobSummary,
  KindNodesResponse,
  LabCheckResponse,
  LabDetailResponse,
  LabHintResponse,
  LabListResponse,
  LabResetResponse,
  LabSolutionResponse,
  LabStartResponse,
  MocksResponse,
  NodeViewResponse,
  ProgressResponse,
  TerminalSessionSummary,
  TopologyResponse,
  type KindNodeView,
} from '@net-dojo/shared';

export const PreflightCheckSchema = z.object({
  code: z.enum([
    'DOCKER_HOST_NOT_LOCAL',
    'DOCKER_UNAVAILABLE',
    'DOCKER_PERMISSION',
    'CGROUP_V1',
    'CGROUP_UNKNOWN',
    'DISK_LOW',
    'MEMORY_LOW',
    'SELINUX_ENFORCING',
  ]),
  ok: z.boolean(),
  severity: z.enum(['error', 'warning']),
  message: z.string(),
});
export type PreflightCheck = z.infer<typeof PreflightCheckSchema>;

export const PreflightReportSchema = z.object({
  ok: z.boolean(),
  checks: z.array(PreflightCheckSchema),
});
export type PreflightReport = z.infer<typeof PreflightReportSchema>;

export class ApiRequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly jobId?: string;

  constructor(code: string, message: string, status: number, jobId?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
    this.jobId = jobId;
  }
}

export async function requestJson<T>(
  path: `/api/${string}`,
  schema: z.ZodType<T>,
  init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown }
): Promise<T> {
  const method = init?.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  let serializedBody: string | undefined;
  if (init?.body !== undefined) {
    headers['content-type'] = 'application/json';
    serializedBody = JSON.stringify(init.body);
  }

  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: serializedBody });
  } catch {
    throw new ApiRequestError('NETWORK_ERROR', 'Cannot reach the Net Dojo API.', 0);
  }

  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const parsed = ApiError.safeParse(body);
    if (parsed.success) {
      throw new ApiRequestError(parsed.data.error.code, parsed.data.error.message, res.status, parsed.data.error.jobId);
    }
    throw new ApiRequestError('HTTP_ERROR', `The API answered with status ${res.status}.`, res.status);
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiRequestError('BAD_RESPONSE', 'The API sent an unexpected response.', res.status);
  }
  return parsed.data;
}

export const getJson = <T>(path: `/api/${string}`, schema: z.ZodType<T>): Promise<T> =>
  requestJson(path, schema, { method: 'GET' });

export const getHealth = () => getJson('/api/health', HealthResponse);
export const getPreflight = () => getJson('/api/preflight', PreflightReportSchema);
export const getEnv = () => getJson('/api/env', EnvStatusResponse);
export const createK8sEnv = () => requestJson('/api/env/k8s', CreateEnvResponse, { method: 'POST', body: {} });
export const getJob = (id: string) => getJson(`/api/jobs/${encodeURIComponent(id)}`, JobSummary);
export const deleteEnv = (env: EnvName) =>
  requestJson(`/api/env/${env}`, DeleteEnvResponse, { method: 'DELETE' });
export const getKindNodes = () => getJson('/api/env/k8s/nodes', KindNodesResponse);
export const getKindNodeView = (node: string, view: KindNodeView) =>
  getJson(`/api/env/k8s/nodes/${encodeURIComponent(node)}/views/${encodeURIComponent(view)}`, NodeViewResponse);
export const getLabs = () => getJson('/api/labs', LabListResponse);
// Accept optional `env` until sh-api adds it to LabDetailResponse in packages/shared.
const LabDetailWithEnvResponse = LabDetailResponse.extend({ env: EnvName.optional() });
export const getLabDetail = (id: string) => getJson(`/api/labs/${id}`, LabDetailWithEnvResponse);
export const startLab = (id: string) => requestJson(`/api/labs/${id}/start`, LabStartResponse, { method: 'POST' });
export const checkLab = (id: string) => requestJson(`/api/labs/${id}/check`, LabCheckResponse, { method: 'POST' });
export const resetLab = (id: string) => requestJson(`/api/labs/${id}/reset`, LabResetResponse, { method: 'POST' });
export const getLabHint = (id: string, level: 1 | 2 | 3) =>
  requestJson(`/api/labs/${id}/hints/${level}`, LabHintResponse, { method: 'POST' });
export const getLabSolution = (id: string) =>
  requestJson(`/api/labs/${id}/solution`, LabSolutionResponse, { method: 'POST' });
export const getLabTopology = (id: string) => getJson(`/api/labs/${id}/topology`, TopologyResponse);
export const getProgress = () => getJson('/api/progress', ProgressResponse);

const TerminalSessionListItem = TerminalSessionSummary.omit({ token: true });
const TerminalSessionsListResponse = z.array(TerminalSessionListItem);
const DeleteTerminalSessionResponse = z.strictObject({ ok: z.literal(true) });
export const getTerminalSessions = () => getJson('/api/terminal/sessions', TerminalSessionsListResponse);
export const createTerminalSession = (node: string, env: EnvName = 'sandbox') =>
  requestJson('/api/terminal/sessions', TerminalSessionSummary, {
    method: 'POST',
    body: { env, node },
  });
export const deleteTerminalSession = (id: string) =>
  requestJson(`/api/terminal/sessions/${id}`, DeleteTerminalSessionResponse, { method: 'DELETE' });

export const getMocks = () => getJson('/api/mocks', MocksResponse);
export const getExamSession = () => getJson('/api/exam/session', ExamSessionResponse);
export const getExamResults = () => getJson('/api/exam/results', ExamResultsResponse);
export const startExam = (mock: string) =>
  requestJson('/api/exam/start', ExamSessionResponse, { method: 'POST', body: { mock } });
export const switchExamIncident = (lab: string) =>
  requestJson('/api/exam/switch', ExamSessionResponse, { method: 'POST', body: { lab } });
export const checkExamIncident = () =>
  requestJson('/api/exam/check', ExamCheckResponse, { method: 'POST', body: {} });
export const submitExam = () =>
  requestJson('/api/exam/submit', ExamSessionResponse, { method: 'POST', body: {} });
export const abandonExam = () =>
  requestJson('/api/exam/abandon', ExamSessionResponse, { method: 'POST', body: {} });
