import { ERROR_CODES, EXAM_ERROR_CODES } from '@net-dojo/shared';
import { LabRuntimeError } from '../labs/runtime/errors.js';

// Exam errors reuse LabRuntimeError so the routes map them the same way (code + HTTP status).

export class ExamError extends LabRuntimeError {
  constructor(message: string, code: string, statusCode: number) {
    super(message, code, statusCode);
    this.name = 'ExamError';
  }
}

export const examActive = () => new ExamError('An exam is starting or running: submit or abandon it first', EXAM_ERROR_CODES.EXAM_ACTIVE, 409);
export const examNotActive = () => new ExamError('No exam is running', EXAM_ERROR_CODES.EXAM_NOT_ACTIVE, 409);
export const examMockNotFound = (id: string) => new ExamError(`Mock '${id}' not found`, EXAM_ERROR_CODES.EXAM_MOCK_NOT_FOUND, 404);
export const examIncidentNotFound = (id: string) =>
  new ExamError(`Incident '${id}' is not part of the running exam`, EXAM_ERROR_CODES.EXAM_INCIDENT_NOT_FOUND, 404);
export const examBusy = () => new ExamError('The sandbox is busy with another exam action', EXAM_ERROR_CODES.EXAM_BUSY, 409);
export const examInProgress = () =>
  new ExamError('An exam is running: hints, solutions, lab Start and Reset, and sandbox Delete are off until it ends', ERROR_CODES.EXAM_IN_PROGRESS, 409);
// The reason may hold host paths (fs error messages): it goes to the API log, never to the response.
export const examStateUnreadable = () =>
  new ExamError(
    'The exam file .data/exam-session.json cannot be used; it was left as it is. See the API log for the reason',
    ERROR_CODES.EXAM_STATE_UNREADABLE,
    503,
  );
