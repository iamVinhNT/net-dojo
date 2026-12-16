import type { FastifyReply } from 'fastify';
import {
  ExamCheckResponse,
  ExamEmptyRequest,
  ExamResultsResponse,
  ExamSessionResponse,
  ExamStartRequest,
  ExamSwitchRequest,
  LAB_ERROR_CODES,
} from '@net-dojo/shared';
import type { z } from 'zod';
import { getExamEngine } from '../exam/index.js';
import { examInProgress } from '../exam/errors.js';
import { LabValidationError } from '../labs/loader/index.js';
import { LabRuntimeError } from '../labs/runtime/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';

// Exam routes (docs/ARCHITECTURE.md "Thi thử", "Contracts"). `session` and `results` are mutating:
// they lock and grade a session past its deadline.

async function run<T>(reply: FastifyReply, fn: () => T | Promise<T>): Promise<T | FastifyReply> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LabRuntimeError) return reply.code(err.statusCode).send(createApiError(err.code, err.message));
    if (err instanceof LabValidationError) {
      return reply.code(503).send(createApiError(LAB_ERROR_CODES.LAB_CATALOG_INVALID, 'Lab catalog failed validation at startup'));
    }
    throw err;
  }
}

export const getExamSessionRoute: RouteDefinition<unknown, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/exam/session',
  mutating: true,
  schemas: { response: ExamSessionResponse },
  handler: async (_req, reply) => run(reply, () => getExamEngine().session()),
};

export const getExamResultsRoute: RouteDefinition<unknown, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/exam/results',
  mutating: true,
  schemas: { response: ExamResultsResponse },
  handler: async (_req, reply) => run(reply, () => getExamEngine().results()),
};

export const postExamStartRoute: RouteDefinition<unknown, unknown, z.infer<typeof ExamStartRequest>, unknown> = {
  method: 'POST',
  path: '/api/exam/start',
  mutating: true,
  schemas: { body: ExamStartRequest, response: ExamSessionResponse },
  handler: async (req, reply) =>
    run(reply, () => {
      const res = getExamEngine().start(req.body.mock);
      reply.code(202);
      return res;
    }),
};

export const postExamSwitchRoute: RouteDefinition<unknown, unknown, z.infer<typeof ExamSwitchRequest>, unknown> = {
  method: 'POST',
  path: '/api/exam/switch',
  mutating: true,
  schemas: { body: ExamSwitchRequest, response: ExamSessionResponse },
  handler: async (req, reply) => run(reply, () => getExamEngine().switch(req.body.lab)),
};

export const postExamCheckRoute: RouteDefinition<unknown, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/exam/check',
  mutating: true,
  schemas: { body: ExamEmptyRequest, response: ExamCheckResponse },
  handler: async (_req, reply) => run(reply, () => getExamEngine().check()),
};

export const postExamSubmitRoute: RouteDefinition<unknown, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/exam/submit',
  mutating: true,
  schemas: { body: ExamEmptyRequest, response: ExamSessionResponse },
  handler: async (_req, reply) => run(reply, () => getExamEngine().submit()),
};

export const postExamAbandonRoute: RouteDefinition<unknown, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/exam/abandon',
  mutating: true,
  schemas: { body: ExamEmptyRequest, response: ExamSessionResponse },
  handler: async (_req, reply) => run(reply, () => getExamEngine().abandon()),
};

/** AC22 gate for lab and env routes: true when the request may go on, else the reply is sent. */
export function examGateOpen(reply: FastifyReply): boolean {
  let err: LabRuntimeError = examInProgress();
  try {
    if (!getExamEngine().gateClosed()) return true;
  } catch (e) {
    // An unreadable exam file closes the gate too (503).
    if (!(e instanceof LabRuntimeError)) throw e;
    err = e;
  }
  reply.code(err.statusCode).send(createApiError(err.code, err.message));
  return false;
}
