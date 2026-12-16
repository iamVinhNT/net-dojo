import { z } from 'zod';
import {
  LAB_ERROR_CODES,
  LabIdParam,
  LabListResponse,
  LabDetailResponse,
  type LabAttempt,
  type LabSummary,
} from '@net-dojo/shared';
import { getLabLoadError, getLoadedLabs, type LoadedLab } from '../labs/loader/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';

/**
 * Task 7 seam: replace with progress/runtime lookup.
 */
function getLabProgressState(labId: string): { passed: boolean; attempt: LabAttempt } {
  void labId;
  return {
    passed: false,
    attempt: {
      started: false,
      hintLevel: 0,
      solutionShown: false,
      passed: false,
    },
  };
}

function toLabSummary(lab: LoadedLab): LabSummary {
  const { passed } = getLabProgressState(lab.id);
  return {
    id: lab.id,
    title: lab.title,
    module: lab.module,
    kind: lab.kind,
    level: lab.level,
    minutes: lab.minutes,
    ...(lab.order !== undefined ? { order: lab.order } : {}),
    competencies: lab.competencies,
    passed,
  };
}

export const getLabsRoute: RouteDefinition<unknown, unknown, unknown, LabSummary[]> = {
  method: 'GET',
  path: '/api/labs',
  mutating: false,
  schemas: {
    response: LabListResponse,
  },
  handler: async (_req, reply) => {
    const loadError = getLabLoadError();
    if (loadError) {
      reply.code(503).send(createApiError(LAB_ERROR_CODES.LAB_CATALOG_INVALID, 'Lab catalog failed validation at startup'));
      return reply;
    }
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

export const getLabDetailRoute: RouteDefinition<LabIdParams, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/labs/:id',
  mutating: false,
  schemas: {
    params: LabIdParam,
    response: LabDetailResponse,
  },
  handler: async (req, reply) => {
    const loadError = getLabLoadError();
    if (loadError) {
      reply.code(503).send(createApiError(LAB_ERROR_CODES.LAB_CATALOG_INVALID, 'Lab catalog failed validation at startup'));
      return reply;
    }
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
      sysAdmin: lab.learner.sysAdmin,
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
