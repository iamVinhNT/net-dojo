import { ERROR_CODES, type ApiError } from '@net-dojo/shared';

export const GUARD_ERROR_CODES = {
  FORBIDDEN_HOST: ERROR_CODES.FORBIDDEN_HOST,
  FORBIDDEN_ORIGIN: ERROR_CODES.FORBIDDEN_ORIGIN,
  FORBIDDEN_CROSS_SITE: ERROR_CODES.FORBIDDEN_CROSS_SITE,
  INVALID_CONTENT_TYPE: ERROR_CODES.INVALID_CONTENT_TYPE,
} as const;

export type GuardErrorCode = (typeof GUARD_ERROR_CODES)[keyof typeof GUARD_ERROR_CODES];

export const API_ERROR_CODES = ERROR_CODES;

export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

export function createApiError(code: string, message: string): ApiError {
  return {
    error: {
      code,
      message,
    },
  };
}
