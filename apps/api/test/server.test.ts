import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { buildServer } from '../src/server/index.js';
import { GUARD_ERROR_CODES, API_ERROR_CODES } from '../src/server/errors.js';

describe('API Server Skeleton & Request Guards', () => {
  describe('Binding & host restrictions', () => {
    it('refuses to build or configure with non-loopback host 0.0.0.0', () => {
      expect(() => buildServer({ host: '0.0.0.0' })).toThrow(/127\.0\.0\.1/);
    });

    it('refuses to build with localhost-by-name as host', () => {
      expect(() => buildServer({ host: 'localhost' })).toThrow(/127\.0\.0\.1/);
    });

    it('refuses to build with IPv6 loopback :: or ::1 as host', () => {
      expect(() => buildServer({ host: '::' })).toThrow(/127\.0\.0\.1/);
      expect(() => buildServer({ host: '::1' })).toThrow(/127\.0\.0\.1/);
    });

    it('refuses to listen on non-loopback host via server.listen', async () => {
      const server = buildServer();
      await expect(server.listen({ host: '0.0.0.0', port: 4100 })).rejects.toThrow(/127\.0\.0\.1/);
    });
  });

  describe('Host header guards', () => {
    it('accepts Host header 127.0.0.1 and localhost (with or without port)', async () => {
      const server = buildServer({ port: 4100 });

      const res1 = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '127.0.0.1:4100' },
      });
      expect(res1.statusCode).toBe(200);

      const res2 = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '127.0.0.1' },
      });
      expect(res2.statusCode).toBe(200);

      const res3 = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: 'localhost:4100' },
      });
      expect(res3.statusCode).toBe(200);

      const res4 = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: 'localhost' },
      });
      expect(res4.statusCode).toBe(200);
    });

    it('rejects foreign Host header such as evil.example with 403 ApiError', async () => {
      const server = buildServer({ port: 4100 });
      const res = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: 'evil.example' },
      });

      expect(res.statusCode).toBe(403);
      const body = JSON.parse(res.body);
      expect(body).toEqual({
        error: {
          code: GUARD_ERROR_CODES.FORBIDDEN_HOST,
          message: expect.stringContaining('Host'),
        },
      });
    });

    it('rejects DNS rebinding style names (e.g. 127.0.0.1.attacker.com or wrong port)', async () => {
      const server = buildServer({ port: 4100 });

      const res1 = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '127.0.0.1.attacker.com' },
      });
      expect(res1.statusCode).toBe(403);

      const res2 = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '127.0.0.1:9999' },
      });
      expect(res2.statusCode).toBe(403);

      const res3 = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '0.0.0.0:4100' },
      });
      expect(res3.statusCode).toBe(403);
    });
  });

  describe('Mutating route guards', () => {
    it('rejects POST with text/plain on mutating route with 403 ApiError', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'POST',
            path: '/api/test-mutation',
            mutating: true,
            handler: async () => ({ status: 'created' }),
          },
        ],
      });

      const res = await server.inject({
        method: 'POST',
        url: '/api/test-mutation',
        headers: {
          host: '127.0.0.1:4100',
          'content-type': 'text/plain',
        },
        body: 'plain text body',
      });

      expect(res.statusCode).toBe(403);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(GUARD_ERROR_CODES.INVALID_CONTENT_TYPE);
    });

    it('rejects POST with a foreign Origin on mutating route with 403 ApiError', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'POST',
            path: '/api/test-mutation',
            mutating: true,
            handler: async () => ({ status: 'created' }),
          },
        ],
      });

      const res = await server.inject({
        method: 'POST',
        url: '/api/test-mutation',
        headers: {
          host: '127.0.0.1:4100',
          origin: 'http://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'test' }),
      });

      expect(res.statusCode).toBe(403);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_ORIGIN);
    });

    it('rejects foreign Sec-Fetch-Site (cross-site) on mutating route with 403 ApiError', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'POST',
            path: '/api/test-mutation',
            mutating: true,
            handler: async () => ({ status: 'created' }),
          },
        ],
      });

      const res = await server.inject({
        method: 'POST',
        url: '/api/test-mutation',
        headers: {
          host: '127.0.0.1:4100',
          origin: 'http://localhost:5273',
          'sec-fetch-site': 'cross-site',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'test' }),
      });

      expect(res.statusCode).toBe(403);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE);
    });

    it('accepts POST with Vite origin (localhost:5273 and 127.0.0.1:5273) and self-origin', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'POST',
            path: '/api/test-mutation',
            mutating: true,
            handler: async () => ({ status: 'created' }),
          },
        ],
      });

      const res1 = await server.inject({
        method: 'POST',
        url: '/api/test-mutation',
        headers: {
          host: '127.0.0.1:4100',
          origin: 'http://localhost:5273',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ok: true }),
      });
      expect(res1.statusCode).toBe(200);

      const res2 = await server.inject({
        method: 'POST',
        url: '/api/test-mutation',
        headers: {
          host: '127.0.0.1:4100',
          origin: 'http://127.0.0.1:5273',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ok: true }),
      });
      expect(res2.statusCode).toBe(200);

      const res3 = await server.inject({
        method: 'POST',
        url: '/api/test-mutation',
        headers: {
          host: '127.0.0.1:4100',
          origin: 'http://127.0.0.1:4100',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ok: true }),
      });
      expect(res3.statusCode).toBe(200);
    });

    it('allows mutating requests without body when no content-type is provided', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'POST',
            path: '/api/test-empty-mutation',
            mutating: true,
            handler: async () => ({ success: true }),
          },
        ],
      });

      const res = await server.inject({
        method: 'POST',
        url: '/api/test-empty-mutation',
        headers: {
          host: '127.0.0.1:4100',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ success: true });
    });

    it('enforces body limit of 1 MiB', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'POST',
            path: '/api/test-body-limit',
            mutating: true,
            handler: async () => ({ success: true }),
          },
        ],
      });

      // 1 MiB + 10 bytes payload
      const largePayload = JSON.stringify({ data: 'a'.repeat(1024 * 1024 + 10) });
      const res = await server.inject({
        method: 'POST',
        url: '/api/test-body-limit',
        headers: {
          host: '127.0.0.1:4100',
          'content-type': 'application/json',
        },
        body: largePayload,
      });

      expect(res.statusCode).toBe(413);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(API_ERROR_CODES.PAYLOAD_TOO_LARGE);
    });
  });

  describe('Validation & Error handling', () => {
    it('returns 400 ApiError naming the invalid param when schema validation fails', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'GET',
            path: '/api/test-param/:labId',
            mutating: false,
            schemas: {
              params: z.object({
                labId: z.string().regex(/^[a-z0-9-]+$/, 'Lab ID must be lowercase alphanumeric and dashes'),
              }),
            },
            handler: async () => ({ ok: true }),
          },
        ],
      });

      const res = await server.inject({
        method: 'GET',
        url: '/api/test-param/INVALID_ID!',
        headers: { host: '127.0.0.1:4100' },
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(API_ERROR_CODES.VALIDATION_FAILED);
      expect(body.error.message).toContain('labId');
    });

    it('returns 400 ApiError naming query parameter when query validation fails', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'GET',
            path: '/api/test-query',
            mutating: false,
            schemas: {
              query: z.object({
                limit: z.coerce.number().int().positive(),
              }),
            },
            handler: async () => ({ ok: true }),
          },
        ],
      });

      const res = await server.inject({
        method: 'GET',
        url: '/api/test-query?limit=-5',
        headers: { host: '127.0.0.1:4100' },
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(API_ERROR_CODES.VALIDATION_FAILED);
      expect(body.error.message).toContain('limit');
    });

    it('returns 400 ApiError naming body field when body validation fails', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'POST',
            path: '/api/test-body',
            mutating: true,
            schemas: {
              body: z.object({
                clusterName: z.string().min(3, 'Name too short'),
              }),
            },
            handler: async () => ({ ok: true }),
          },
        ],
      });

      const res = await server.inject({
        method: 'POST',
        url: '/api/test-body',
        headers: {
          host: '127.0.0.1:4100',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ clusterName: 'a' }),
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(API_ERROR_CODES.VALIDATION_FAILED);
      expect(body.error.message).toContain('clusterName');
    });

    it('returns 404 ApiError for unknown routes', async () => {
      const server = buildServer({ port: 4100 });
      const res = await server.inject({
        method: 'GET',
        url: '/api/unknown-endpoint',
        headers: { host: '127.0.0.1:4100' },
      });

      expect(res.statusCode).toBe(404);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(API_ERROR_CODES.NOT_FOUND);
      expect(body.error.message).toBe('Route not found');
      expect(res.body).not.toContain('/api/unknown-endpoint');
    });

    it('returns 500 without stack traces or file paths in the body on unhandled errors', async () => {
      const server = buildServer({
        port: 4100,
        extraRoutes: [
          {
            method: 'GET',
            path: '/api/test-error',
            mutating: false,
            handler: async () => {
              throw new Error('Database crash at /var/secrets/key.pem: line 42');
            },
          },
        ],
      });

      const res = await server.inject({
        method: 'GET',
        url: '/api/test-error',
        headers: { host: '127.0.0.1:4100' },
      });

      expect(res.statusCode).toBe(500);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe(API_ERROR_CODES.INTERNAL_ERROR);
      expect(body.error.message).toBe('Internal server error');
      expect(res.body).not.toContain('stack');
      expect(res.body).not.toContain('/var/secrets');
      expect(res.body).not.toContain('Database crash');
    });
  });

  describe('Core endpoints', () => {
    it('GET /api/health returns ok and app version', async () => {
      const server = buildServer({ port: 4100 });
      const res = await server.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '127.0.0.1:4100' },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body).toEqual({
        ok: true,
        version: '0.1.0',
      });
    });
  });
});
