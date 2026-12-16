import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { LAB_ERROR_CODES, LabIdParam, TopologyResponse } from '@net-dojo/shared';
import { getExamEngine } from '../exam/index.js';
import { getLabLoadError, getLoadedLabs, type LoadedLab } from '../labs/loader/index.js';
import { LabRuntimeError, getLabRuntime } from '../labs/runtime/index.js';
import { readLiveTopology } from '../labs/topology/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';

type LabIdParams = z.infer<typeof LabIdParam>;

function notFound(reply: FastifyReply, id: string): FastifyReply {
  return reply.code(404).send(createApiError(LAB_ERROR_CODES.LAB_NOT_FOUND, `Lab '${id}' not found`));
}

export const getTopologyRoute: RouteDefinition<LabIdParams, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/labs/:id/topology',
  mutating: false,
  schemas: {
    params: LabIdParam,
    response: TopologyResponse,
  },
  handler: async (req, reply) => {
    if (getLabLoadError()) {
      reply
        .code(503)
        .send(createApiError(LAB_ERROR_CODES.LAB_CATALOG_INVALID, 'Lab catalog failed validation at startup'));
      return reply;
    }

    try {
      // While an exam owns the sandbox, only its current incident has a topology to show.
      const exam = getExamEngine().owner();
      let lab: LoadedLab | undefined;
      if (exam) {
        lab = exam.current.id === req.params.id ? exam.current : undefined;
        const known = exam.incidents.has(req.params.id) || getLoadedLabs().some((l) => l.id === req.params.id);
        if (!lab && !known) return notFound(reply, req.params.id);
      } else {
        lab = getLoadedLabs().find((l) => l.id === req.params.id);
        if (!lab) return notFound(reply, req.params.id);
        if (!getLabRuntime().getProgressState(lab.id).attempt.started) lab = undefined;
      }
      if (!lab || lab.env !== 'sandbox' || !lab.topology) {
        return reply.code(409).send(createApiError(LAB_ERROR_CODES.LAB_NOT_STARTED, 'Lab has not been started yet'));
      }

      const live = await readLiveTopology(lab.topology);
      return {
        declared: lab.topology,
        live,
        readAt: new Date().toISOString(),
      };
    } catch (err) {
      if (err instanceof LabRuntimeError) {
        return reply.code(err.statusCode).send(createApiError(err.code, err.message));
      }
      throw err;
    }
  },
};
