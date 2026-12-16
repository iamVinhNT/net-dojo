import { z } from 'zod';
import { LAB_ERROR_CODES, LabIdParam, TopologyResponse } from '@net-dojo/shared';
import { getLabLoadError, getLoadedLabs } from '../labs/loader/index.js';
import { LabRuntimeError, getLabRuntime } from '../labs/runtime/index.js';
import { readLiveTopology } from '../labs/topology/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';

type LabIdParams = z.infer<typeof LabIdParam>;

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

    const lab = getLoadedLabs().find((l) => l.id === req.params.id);
    if (!lab) {
      reply
        .code(404)
        .send(createApiError(LAB_ERROR_CODES.LAB_NOT_FOUND, `Lab '${req.params.id}' not found`));
      return reply;
    }

    const { attempt } = getLabRuntime().getProgressState(lab.id);
    if (!attempt.started || lab.env !== 'sandbox' || !lab.topology) {
      reply
        .code(409)
        .send(createApiError(LAB_ERROR_CODES.LAB_NOT_STARTED, 'Lab has not been started yet'));
      return reply;
    }

    try {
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
