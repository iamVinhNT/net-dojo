import { ERROR_CODES, EXAM_ERROR_CODES, LAB_ERROR_CODES, TERMINAL_ERROR_CODES } from '@net-dojo/shared';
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
      case EXAM_ERROR_CODES.EXAM_ACTIVE:
        return {
          cause: 'An exam session is already active or starting.',
          nextStep: 'Submit or abandon the current exam before starting another one.',
          code: error.code,
          status: error.status,
        };
      case EXAM_ERROR_CODES.EXAM_NOT_ACTIVE:
        return {
          cause: 'There is no active exam session.',
          nextStep: 'Return to Exam to start a mock exam.',
          code: error.code,
          status: error.status,
        };
      case EXAM_ERROR_CODES.EXAM_MOCK_NOT_FOUND:
        return {
          cause: 'This mock exam does not exist.',
          nextStep: 'Return to Exam and choose an available mock.',
          code: error.code,
          status: error.status,
        };
      case EXAM_ERROR_CODES.EXAM_INCIDENT_NOT_FOUND:
        return {
          cause: 'This incident is not part of the running exam.',
          nextStep: 'Select one of the incidents in the current exam.',
          code: error.code,
          status: error.status,
        };
      case EXAM_ERROR_CODES.EXAM_BUSY:
        return {
          cause: 'Another exam action is running, try again in a moment.',
          nextStep: 'Wait a moment and retry.',
          code: error.code,
          status: error.status,
        };
      case ERROR_CODES.EXAM_IN_PROGRESS:
        return {
          cause: 'An exam is running.',
          nextStep: 'Submit or abandon the exam before using hints, solutions, or starting/resetting labs.',
          code: error.code,
          status: error.status,
        };
      case ERROR_CODES.EXAM_STATE_UNREADABLE:
        return {
          cause: 'The exam session file could not be read.',
          nextStep: 'Inspect `.data/exam-session.json` for syntax errors or back it up before retrying.',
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
      case LAB_ERROR_CODES.LAB_NOT_FOUND:
        return {
          cause: 'This lab does not exist in the catalog.',
          nextStep: 'Return to Labs and pick an available lab.',
          code: error.code,
          status: error.status,
        };
      case LAB_ERROR_CODES.LAB_NOT_STARTED:
        return {
          cause: 'This lab has not been started yet.',
          nextStep: 'Click Start lab first to create its network namespaces.',
          code: error.code,
          status: error.status,
        };
      case LAB_ERROR_CODES.LAB_SETUP_FAILED:
        return {
          cause: 'The lab failed to start its network topology in the sandbox.',
          nextStep: 'Check Environment checks and Docker status, then try Start lab again.',
          code: error.code,
          status: error.status,
          detail: error.message || undefined,
        };
      case LAB_ERROR_CODES.LAB_CHECK_INFRA_ERROR:
        return {
          cause: 'The check runner could not reach the sandbox.',
          nextStep: 'Ensure the sandbox is running on Environment or Reset the lab, then retry Check.',
          code: error.code,
          status: error.status,
          detail: error.message || undefined,
        };
      case TERMINAL_ERROR_CODES.ENV_NOT_READY:
        return {
          cause: 'The network sandbox is not running.',
          nextStep: 'Start the lab first to bring up the sandbox container.',
          code: error.code,
          status: error.status,
        };
      case TERMINAL_ERROR_CODES.TERMINAL_BUSY:
        return {
          cause: 'The maximum number of terminal sessions is already open.',
          nextStep: 'Close an existing session or switch to an open node.',
          code: error.code,
          status: error.status,
        };
      case TERMINAL_ERROR_CODES.TERMINAL_START_FAILED:
        return {
          cause: 'The terminal session failed to start in the sandbox.',
          nextStep: 'Check that the lab is running, then click Reconnect.',
          code: error.code,
          status: error.status,
          detail: error.message || undefined,
        };
      case TERMINAL_ERROR_CODES.TERMINAL_NOT_FOUND:
      case TERMINAL_ERROR_CODES.TERMINAL_TOKEN_INVALID:
        return {
          cause: 'This terminal session expired or was closed.',
          nextStep: 'Open a new shell session for this node.',
          code: error.code,
          status: error.status,
        };
      case ERROR_CODES.JOB_RUNNING:
        return {
          cause: 'An environment creation job is already running.',
          nextStep: 'Wait for the active job to finish.',
          code: error.code,
          status: error.status,
        };
      case ERROR_CODES.TOOL_CHECKSUM_MISMATCH:
        return {
          cause: 'A pinned tool binary failed its sha256 checksum check.',
          nextStep: 'Remove the corrupt file in `.data/bin/` and retry.',
          code: error.code,
          status: error.status,
          detail: error.message || undefined,
        };
      case ERROR_CODES.IMAGE_PRELOAD_FAILED:
        return {
          cause: 'Could not preload a required container image.',
          nextStep: 'Ensure Docker has internet access for the first pull and retry.',
          code: error.code,
          status: error.status,
          detail: error.message || undefined,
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
