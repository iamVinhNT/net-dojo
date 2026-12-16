import { API_ERROR_CODES } from '../server/errors.js';
import { TERMINAL_ERROR_CODES } from '@net-dojo/shared';

/** 503 code shared with the upgrade handler (not a terminal-specific code). */
export const SERVICE_UNAVAILABLE_CODE = 'SERVICE_UNAVAILABLE';

export class TerminalError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'TerminalError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class EnvNotReadyError extends TerminalError {
  constructor(message = 'Sandbox environment is not ready') {
    super(TERMINAL_ERROR_CODES.ENV_NOT_READY, message, 409);
    this.name = 'EnvNotReadyError';
  }
}

export class TerminalBadRequestError extends TerminalError {
  constructor(message: string) {
    super(API_ERROR_CODES.BAD_REQUEST, message, 400);
    this.name = 'TerminalBadRequestError';
  }
}

export class TerminalBusyError extends TerminalError {
  constructor(message = 'Maximum number of concurrent terminal sessions reached') {
    super(TERMINAL_ERROR_CODES.TERMINAL_BUSY, message, 409);
    this.name = 'TerminalBusyError';
  }
}

export class TerminalNotFoundError extends TerminalError {
  constructor(id: string) {
    super(
      TERMINAL_ERROR_CODES.TERMINAL_NOT_FOUND,
      `Terminal session not found: "${id}"`,
      404,
    );
    this.name = 'TerminalNotFoundError';
  }
}

export class TerminalStartFailedError extends TerminalError {
  constructor(message = 'Terminal process failed to start within timeout') {
    super(TERMINAL_ERROR_CODES.TERMINAL_START_FAILED, message, 500);
    this.name = 'TerminalStartFailedError';
  }
}

export class TerminalTokenInvalidError extends TerminalError {
  constructor(message = 'Forbidden: invalid terminal session token') {
    super(TERMINAL_ERROR_CODES.TERMINAL_TOKEN_INVALID, message, 403);
    this.name = 'TerminalTokenInvalidError';
  }
}

/**
 * Docker did not give a definite answer about the sandbox container (timeout,
 * daemon error). The request fails with 503 and the session is kept.
 */
export class TerminalUnavailableError extends TerminalError {
  constructor(
    message = 'Docker did not answer about the terminal container; try again',
  ) {
    super(SERVICE_UNAVAILABLE_CODE, message, 503);
    this.name = 'TerminalUnavailableError';
  }
}
