import { ERROR_CODES, LAB_ERROR_CODES } from '@net-dojo/shared';
import { ApiRequestError } from './api.js';

export interface DescribedError {
  cause: string;
  nextStep: string;
  code: string;
  status: number;
  detail?: string;
}

/**
 * Translate an API or network error into a clear, actionable message (AC29):
 * what happened and what the user can do next.
 */
export function describeApiError(error: unknown): DescribedError {
  if (error instanceof ApiRequestError) {
    switch (error.code) {
      case 'NETWORK_ERROR':
        return {
          cause: 'The Net Dojo API is not answering.',
          nextStep: 'Start it with `npm run dev`, then retry.',
          code: error.code,
          status: error.status,
        };
      case LAB_ERROR_CODES.LAB_BUSY:
        return {
          cause: 'A lab operation is currently running on the sandbox.',
          nextStep: 'Wait for the active Start, Check, or Reset to finish, then try again.',
          code: error.code,
          status: error.status,
        };
      case ERROR_CODES.DOCKER_UNAVAILABLE:
        return {
          cause: 'Docker is not reachable or not running.',
          nextStep: 'Start the Docker daemon, check Environment checks, and retry.',
          code: error.code,
          status: error.status,
        };
      case ERROR_CODES.PROGRESS_STATE_UNREADABLE:
        return {
          cause: 'Your saved progress file could not be read.',
          nextStep: 'Inspect `.data/progress.json` for syntax errors or back it up before retrying.',
          code: error.code,
          status: error.status,
        };
      case LAB_ERROR_CODES.LAB_CATALOG_INVALID:
        return {
          cause: 'One or more lab files failed validation when the API started.',
          nextStep: 'Run `npm run labs:validate` to see the invalid file and fix it.',
          code: error.code,
          status: error.status,
        };
      case ERROR_CODES.FORBIDDEN_HOST:
      case ERROR_CODES.FORBIDDEN_ORIGIN:
      case ERROR_CODES.FORBIDDEN_CROSS_SITE:
        return {
          cause: 'The API rejected the request because of its host or origin.',
          nextStep: 'Open Net Dojo via http://127.0.0.1:5273 or http://localhost:5273, then retry.',
          code: error.code,
          status: error.status,
        };
      default:
        return {
          cause: 'The request failed.',
          nextStep: 'Retry the action, or check the API terminal output for details.',
          code: error.code,
          status: error.status,
          detail: error.message || undefined,
        };
    }
  }

  if (error instanceof Error) {
    return {
      cause: 'An unexpected error occurred.',
      nextStep: 'Retry the action, or reload the page.',
      code: 'UNKNOWN_ERROR',
      status: 0,
      detail: error.message || undefined,
    };
  }

  return {
    cause: 'An unexpected error occurred.',
    nextStep: 'Retry the action, or reload the page.',
    code: 'UNKNOWN_ERROR',
    status: 0,
  };
}
