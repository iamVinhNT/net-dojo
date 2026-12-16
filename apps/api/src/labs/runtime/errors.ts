import { ERROR_CODES, LAB_ERROR_CODES } from '@net-dojo/shared';

export class LabRuntimeError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(message: string, code: string, statusCode = 400) {
    super(message);
    this.name = 'LabRuntimeError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class LabNotFoundError extends LabRuntimeError {
  constructor(labId: string) {
    super(`Lab "${labId}" was not found`, LAB_ERROR_CODES.LAB_NOT_FOUND, 404);
    this.name = 'LabNotFoundError';
  }
}

export class LabNotStartedError extends LabRuntimeError {
  constructor(message = 'Lab has not been started yet') {
    super(message, LAB_ERROR_CODES.LAB_NOT_STARTED, 409);
    this.name = 'LabNotStartedError';
  }
}

export class LabBusyError extends LabRuntimeError {
  constructor(message = 'Sandbox is busy with another operation') {
    super(message, LAB_ERROR_CODES.LAB_BUSY, 409);
    this.name = 'LabBusyError';
  }
}

export class InvalidHintLevelError extends LabRuntimeError {
  constructor(message: string) {
    super(message, LAB_ERROR_CODES.INVALID_HINT_LEVEL, 400);
    this.name = 'InvalidHintLevelError';
  }
}

export class LabSetupFailedError extends LabRuntimeError {
  constructor(message = 'Lab sandbox setup failed') {
    super(message, LAB_ERROR_CODES.LAB_SETUP_FAILED, 500);
    this.name = 'LabSetupFailedError';
  }
}

export class EnvNotReadyError extends LabRuntimeError {
  constructor(message: string) {
    super(message, ERROR_CODES.ENV_NOT_READY, 409);
    this.name = 'EnvNotReadyError';
  }
}
