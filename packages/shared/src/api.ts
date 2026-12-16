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
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const ApiErrorDetail = z.strictObject({
  code: z.string().min(1, 'Error code must not be empty'),
  message: z.string().min(1, 'Error message must not be empty'),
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

/** State of one learning environment (`GET /api/env`). */
export const EnvState = z.strictObject({
  state: z.enum(['running', 'stopped', 'absent']),
  imageTag: z.string().nullable(),
  startedAt: z.string().nullable(),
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
