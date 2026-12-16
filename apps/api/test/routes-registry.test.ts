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
      { method: 'GET', path: '/api/env', mutating: false },
      { method: 'DELETE', path: '/api/env/:env', mutating: true },
    ]);
  });

  it('keeps the set of mutating routes explicit', () => {
    const mutating = listRoutes()
      .filter((r) => r.mutating)
      .map((r) => `${r.method} ${r.path}`);
    expect(mutating).toEqual(['DELETE /api/env/:env']);
  });
});
