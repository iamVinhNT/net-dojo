import { ProgressResponse } from '@net-dojo/shared';
import { getLabRuntime } from '../labs/runtime/index.js';
import { ProgressUnreadableError } from '../progress/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';

export const getProgressRoute: RouteDefinition<unknown, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/progress',
  mutating: false,
  schemas: {
    response: ProgressResponse,
  },
  handler: async (_req, reply) => {
    try {
      return getLabRuntime().getProgressFile();
    } catch (err) {
      if (err instanceof ProgressUnreadableError) {
        return reply.code(err.statusCode).send(createApiError(err.code, err.message));
      }
      throw err;
    }
  },
};
