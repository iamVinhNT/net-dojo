import { describe, it, expect } from 'vitest';
import config from '../vite.config.js';

describe('Vite dev server (PRD AC33, D4)', () => {
  it('binds loopback on 5273 only, accepts only loopback Host names and proxies /api to 4100', () => {
    const server = (config as { server: Record<string, unknown> }).server;
    expect(server.host).toBe('127.0.0.1');
    expect(server.port).toBe(5273);
    expect(server.strictPort).toBe(true);
    expect(server.allowedHosts).toEqual(['127.0.0.1', 'localhost']);
    const api = (server.proxy as Record<string, { target: string; ws?: boolean }>)['/api'];
    expect(api?.target).toBe('http://127.0.0.1:4100');
    // A ws proxy would skip the Host checks of Vite and the API (security review r1, B2).
    expect(api?.ws).toBeUndefined();
  });
});
