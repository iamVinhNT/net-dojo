import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  LAB_ERROR_CODES,
  LabCheckResponse,
  LabDetailResponse,
  LabHintParam,
  LabHintResponse,
  LabIdParam,
  LabListResponse,
  LabResetResponse,
  LabSolutionResponse,
  LabStartResponse,
  type LabAttempt,
  type LabSummary,
} from '@net-dojo/shared';
import { getLabLoadError, getLoadedLabs, type LoadedLab } from '../labs/loader/index.js';
import { LabRuntimeError, getLabRuntime } from '../labs/runtime/index.js';
import { createApiError } from '../server/errors.js';
import { clearReservedPortsForEnv } from '../terminal/index.js';
import type { RouteDefinition } from './registry.js';
import { examGateOpen } from './exam.js';

function getLabProgressState(labId: string): { passed: boolean; assisted: boolean; attempt: LabAttempt } {
  return getLabRuntime().getProgressState(labId);
}

function toLabSummary(lab: LoadedLab): LabSummary {
  const { passed, assisted } = getLabProgressState(lab.id);
  return {
    id: lab.id,
    title: lab.title,
    module: lab.module,
    env: lab.env,
    kind: lab.kind,
    level: lab.level,
    minutes: lab.minutes,
    ...(lab.order !== undefined ? { order: lab.order } : {}),
    competencies: lab.competencies,
    passed,
    assisted,
  };
}

export function ensureCatalogValid(reply: FastifyReply): boolean {
  const loadError = getLabLoadError();
  if (loadError) {
    reply
      .code(503)
      .send(createApiError(LAB_ERROR_CODES.LAB_CATALOG_INVALID, 'Lab catalog failed validation at startup'));
    return false;
  }
  return true;
}

function handleLabError(err: unknown, reply: FastifyReply): FastifyReply {
  if (err instanceof LabRuntimeError) {
    return reply.code(err.statusCode).send(createApiError(err.code, err.message));
  }
  throw err;
}

export const getLabsRoute: RouteDefinition<unknown, unknown, unknown, LabSummary[]> = {
  method: 'GET',
  path: '/api/labs',
  mutating: false,
  schemas: {
    response: LabListResponse,
  },
  handler: async (_req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    const labs = [...getLoadedLabs()].sort(
      (a, b) =>
        a.module - b.module ||
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a.id.localeCompare(b.id),
    );
    return labs.map(toLabSummary);
  },
};

type LabIdParams = z.infer<typeof LabIdParam>;
type LabHintParams = z.infer<typeof LabHintParam>;

export const getLabDetailRoute: RouteDefinition<LabIdParams, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/labs/:id',
  mutating: false,
  schemas: {
    params: LabIdParam,
    response: LabDetailResponse,
  },
  handler: async (req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    const lab = getLoadedLabs().find((l) => l.id === req.params.id);
    if (!lab) {
      reply.code(404).send(createApiError(LAB_ERROR_CODES.LAB_NOT_FOUND, `Lab '${req.params.id}' not found`));
      return reply;
    }

    const { attempt } = getLabProgressState(lab.id);
    return {
      ...toLabSummary(lab),
      objectives: lab.objectives,
      lesson: lab.lesson,
      nodes: lab.topology?.nodes ?? [],
      checks: lab.checks.map((c) => ({
        id: c.id,
        description: c.description,
        weight: c.weight,
      })),
      attempt,
    };
  },
};

export const startLabRoute: RouteDefinition<LabIdParams, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/labs/:id/start',
  mutating: true,
  schemas: {
    params: LabIdParam,
    response: LabStartResponse,
  },
  handler: async (req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    if (!examGateOpen(reply)) return reply;
    try {
      const result = await getLabRuntime().startLab(req.params.id);
      if (getLabRuntime().getActiveLab()?.env === 'sandbox') {
        clearReservedPortsForEnv('sandbox');
      }
      return result;
    } catch (err) {
      return handleLabError(err, reply);
    }
  },
};

export const checkLabRoute: RouteDefinition<LabIdParams, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/labs/:id/check',
  mutating: true,
  schemas: {
    params: LabIdParam,
    response: LabCheckResponse,
  },
  handler: async (req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    try {
      return await getLabRuntime().checkLab(req.params.id);
    } catch (err) {
      return handleLabError(err, reply);
    }
  },
};

export const resetLabRoute: RouteDefinition<LabIdParams, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/labs/:id/reset',
  mutating: true,
  schemas: {
    params: LabIdParam,
    response: LabResetResponse,
  },
  handler: async (req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    if (!examGateOpen(reply)) return reply;
    try {
      return await getLabRuntime().resetLab(req.params.id);
    } catch (err) {
      return handleLabError(err, reply);
    }
  },
};

export const hintLabRoute: RouteDefinition<LabHintParams, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/labs/:id/hints/:level',
  mutating: true,
  schemas: {
    params: LabHintParam,
    response: LabHintResponse,
  },
  handler: async (req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    if (!examGateOpen(reply)) return reply;
    try {
      return getLabRuntime().getHint(req.params.id, req.params.level);
    } catch (err) {
      return handleLabError(err, reply);
    }
  },
};

export const solutionLabRoute: RouteDefinition<LabIdParams, unknown, unknown, unknown> = {
  method: 'POST',
  path: '/api/labs/:id/solution',
  mutating: true,
  schemas: {
    params: LabIdParam,
    response: LabSolutionResponse,
  },
  handler: async (req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    if (!examGateOpen(reply)) return reply;
    try {
      return getLabRuntime().getSolution(req.params.id);
    } catch (err) {
      return handleLabError(err, reply);
    }
  },
};
