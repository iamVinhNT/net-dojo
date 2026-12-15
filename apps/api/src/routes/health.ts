import { HealthResponse } from '@net-dojo/shared';
import type { RouteDefinition } from './registry.js';

export const APP_VERSION = '0.1.0';

export const healthRoute: RouteDefinition<unknown, unknown, unknown, HealthResponse> = {
  method: 'GET',
  path: '/api/health',
  mutating: false,
  schemas: {
    response: HealthResponse,
  },
  handler: async () => ({
    ok: true,
    version: APP_VERSION,
  }),
};
