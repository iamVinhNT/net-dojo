import { describe, it, expect } from 'vitest';
import { listRoutes } from '../src/server/index.js';

describe('route registry', () => {
  it('lists every app route with its mutating flag', () => {
    // Change this list on purpose when a route is added: every state-changing route must be reviewed.
    expect(listRoutes()).toEqual([
      { method: 'GET', path: '/api/health', mutating: false },
      { method: 'GET', path: '/api/preflight', mutating: false },
      { method: 'GET', path: '/api/labs', mutating: false },
      { method: 'GET', path: '/api/labs/:id', mutating: false },
      { method: 'POST', path: '/api/labs/:id/start', mutating: true },
      { method: 'POST', path: '/api/labs/:id/check', mutating: true },
      { method: 'POST', path: '/api/labs/:id/reset', mutating: true },
      { method: 'POST', path: '/api/labs/:id/hints/:level', mutating: true },
      { method: 'POST', path: '/api/labs/:id/solution', mutating: true },
      { method: 'GET', path: '/api/progress', mutating: false },
      { method: 'GET', path: '/api/env', mutating: false },
      { method: 'POST', path: '/api/env/k8s', mutating: true },
      { method: 'DELETE', path: '/api/env/:env', mutating: true },
      { method: 'GET', path: '/api/env/k8s/nodes', mutating: false },
      { method: 'GET', path: '/api/env/k8s/nodes/:node/views/:view', mutating: false },
      { method: 'GET', path: '/api/jobs/:id', mutating: false },
      { method: 'GET', path: '/api/jobs/:id/events', mutating: false },
      { method: 'GET', path: '/api/labs/:id/topology', mutating: false },
      { method: 'GET', path: '/api/mocks', mutating: false },
      { method: 'GET', path: '/api/exam/session', mutating: true },
      { method: 'GET', path: '/api/exam/results', mutating: true },
      { method: 'POST', path: '/api/exam/start', mutating: true },
      { method: 'POST', path: '/api/exam/switch', mutating: true },
      { method: 'POST', path: '/api/exam/check', mutating: true },
      { method: 'POST', path: '/api/exam/submit', mutating: true },
      { method: 'POST', path: '/api/exam/abandon', mutating: true },
      { method: 'POST', path: '/api/terminal/sessions', mutating: true },
      { method: 'GET', path: '/api/terminal/sessions', mutating: false },
      { method: 'DELETE', path: '/api/terminal/sessions/:id', mutating: true },
      { method: 'GET', path: '/api/terminal/sessions/:id/ws', mutating: false },
    ]);
  });

  it('keeps the set of mutating routes explicit', () => {
    const mutating = listRoutes()
      .filter((r) => r.mutating)
      .map((r) => `${r.method} ${r.path}`);
    expect(mutating).toEqual([
      'POST /api/labs/:id/start',
      'POST /api/labs/:id/check',
      'POST /api/labs/:id/reset',
      'POST /api/labs/:id/hints/:level',
      'POST /api/labs/:id/solution',
      'POST /api/env/k8s',
      'DELETE /api/env/:env',
      'GET /api/exam/session',
      'GET /api/exam/results',
      'POST /api/exam/start',
      'POST /api/exam/switch',
      'POST /api/exam/check',
      'POST /api/exam/submit',
      'POST /api/exam/abandon',
      'POST /api/terminal/sessions',
      'DELETE /api/terminal/sessions/:id',
    ]);
  });
});
