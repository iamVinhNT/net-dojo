import { MocksResponse, type MockSummary } from '@net-dojo/shared';
import { getLoadedMocks } from '../labs/loader/index.js';
import { ensureCatalogValid } from './labs.js';
import type { RouteDefinition } from './registry.js';

/** `GET /api/mocks`: the mock exams under labs/mock/ (docs/ARCHITECTURE.md "Thi thử"). */
export const getMocksRoute: RouteDefinition<unknown, unknown, unknown, MockSummary[]> = {
  method: 'GET',
  path: '/api/mocks',
  mutating: false,
  schemas: { response: MocksResponse },
  handler: async (_req, reply) => {
    if (!ensureCatalogValid(reply)) return reply;
    return getLoadedMocks().map((mock) => ({
      id: mock.id,
      title: mock.title,
      minutes: mock.minutes,
      passPercent: mock.passPercent,
      incidents: mock.labs.map((lab, i) => ({
        slot: i + 1,
        lab: lab.id,
        title: lab.title,
        module: lab.module,
        weight: mock.incidents[i]!.weight,
      })),
    }));
  },
};
