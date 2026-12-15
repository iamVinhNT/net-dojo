import * as net from 'node:net';
import { describe, it, expect } from 'vitest';
import {
  buildServer,
  resolvePort,
  scrubUrl,
  isAllowedOrigin,
  resolveAllowDevOrigins,
} from '../src/server/index.js';
import { registerRoute } from '../src/routes/registry.js';
import { GUARD_ERROR_CODES, API_ERROR_CODES } from '../src/server/errors.js';
import { injectLocal } from './helpers/inject.js';

function sendRawHttpRequest(
  port: number,
  rawRequest: string,
): Promise<{ statusLine: string; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const client = net.createConnection({ host: '127.0.0.1', port }, () => {
      client.write(rawRequest);
    });

    let rawResponse = '';
    client.on('data', (chunk) => {
      rawResponse += chunk.toString('utf-8');
    });

    client.on('end', () => {
      const parts = rawResponse.split('\r\n\r\n');
      const headerPart = parts[0] || '';
      const body = parts.slice(1).join('\r\n\r\n');
      const headerLines = headerPart.split('\r\n');
      const statusLine = headerLines[0] || '';
      const headers: Record<string, string> = {};
      for (let i = 1; i < headerLines.length; i++) {
        const line = headerLines[i];
        if (!line) continue;
        const colonIdx = line.indexOf(':');
        if (colonIdx > 0) {
          const key = line.slice(0, colonIdx).trim().toLowerCase();
          const val = line.slice(colonIdx + 1).trim();
          headers[key] = val;
        }
      }
      resolve({ statusLine, headers, body });
    });

    client.on('error', (err) => {
      reject(err);
    });
  });
}

describe('F1: Route guards apply to all non-GET routes & fail-closed', () => {
  it('registerRoute throws if a non-GET route declares mutating: false', () => {
    expect(() => {
      registerRoute({
        method: 'POST',
        path: '/api/f1-fail-closed',
        mutating: false,
        handler: async () => ({ ok: true }),
      });
    }).toThrow(/must declare mutating: true/i);
  });

  it('temporary GET route marked mutating: true gets mutating guards', async () => {
    const server = buildServer({
      port: 4100,
      extraRoutes: [
        {
          method: 'GET',
          path: '/api/f1-mutating-get',
          mutating: true,
          handler: async () => ({ ok: true }),
        },
      ],
    });

    // Foreign origin should be rejected with 403 FORBIDDEN_ORIGIN
    const resOrigin = await injectLocal(server, {
      method: 'GET',
      url: '/api/f1-mutating-get',
      headers: {
        origin: 'http://evil.example',
      },
    });
    expect(resOrigin.statusCode).toBe(403);
    expect(JSON.parse(resOrigin.body).error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_ORIGIN);

    // Cross-site Sec-Fetch-Site should be rejected with 403 FORBIDDEN_CROSS_SITE
    const resFetch = await injectLocal(server, {
      method: 'GET',
      url: '/api/f1-mutating-get',
      headers: {
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(resFetch.statusCode).toBe(403);
    expect(JSON.parse(resFetch.body).error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE);

    // Valid GET on mutating route succeeds
    const resOk = await injectLocal(server, {
      method: 'GET',
      url: '/api/f1-mutating-get',
      headers: {
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(resOk.statusCode).toBe(200);
  });
});

describe('F2 & F3: Sec-Fetch-Site & Origin rules', () => {
  const mutatingRoute = {
    method: 'POST' as const,
    path: '/api/f2-guard-test',
    mutating: true,
    handler: async () => ({ status: 'success' }),
  };

  it('F3: rejects same-site Sec-Fetch-Site request with 403', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });
    const res = await injectLocal(server, {
      method: 'POST',
      url: '/api/f2-guard-test',
      headers: {
        'sec-fetch-site': 'same-site',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE);
  });

  it('F2: rejects cross-site Sec-Fetch-Site even if Origin looks allowed', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });
    const res = await injectLocal(server, {
      method: 'POST',
      url: '/api/f2-guard-test',
      headers: {
        'sec-fetch-site': 'cross-site',
        origin: 'http://localhost:5273',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE);
  });

  it('F2: allows Sec-Fetch-Site same-origin or none when Origin is allowed', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });

    const res1 = await injectLocal(server, {
      method: 'POST',
      url: '/api/f2-guard-test',
      headers: {
        'sec-fetch-site': 'same-origin',
        origin: 'http://localhost:5273',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(res1.statusCode).toBe(200);

    const res2 = await injectLocal(server, {
      method: 'POST',
      url: '/api/f2-guard-test',
      headers: {
        'sec-fetch-site': 'none',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(res2.statusCode).toBe(200);
  });

  it('F2: allows non-browser client when both Sec-Fetch-Site and Origin are absent', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });
    const res = await injectLocal(server, {
      method: 'POST',
      url: '/api/f2-guard-test',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(200);
  });

  it('F2: rejects request when Sec-Fetch-Site is absent but Origin is foreign', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });
    const res = await injectLocal(server, {
      method: 'POST',
      url: '/api/f2-guard-test',
      headers: {
        origin: 'http://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_ORIGIN);
  });
});

describe('F4: Framework errors, input reflection, and security headers', () => {
  it('F4: bad URL component returns 400 ApiError without echoing input', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, {
      method: 'GET',
      url: '/%zz',
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.error).toBeDefined();
    expect(body.error.code).toBeDefined();
    expect(res.body).not.toContain('%zz');
  });

  it('F4: bad URL component with invalid Host runs Host check and returns 403 ApiError', async () => {
    const server = buildServer({ port: 4100 });
    const res = await server.inject({
      method: 'GET',
      url: '/%zz',
      headers: {
        host: 'evil.example',
      },
    });
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_HOST);
  });

  it('F4: 404 handler does not echo the requested URL', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, {
      method: 'GET',
      url: '/<script>alert(1)</script>',
    });
    expect(res.statusCode).toBe(404);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(API_ERROR_CODES.NOT_FOUND);
    expect(res.body).not.toContain('<script>');
  });

  it('F4: every API response includes X-Content-Type-Options: nosniff and Cache-Control: no-store', async () => {
    const server = buildServer({ port: 4100 });

    const res200 = await injectLocal(server, '/api/health');
    expect(res200.headers['x-content-type-options']).toBe('nosniff');
    expect(res200.headers['cache-control']).toBe('no-store');

    const res404 = await injectLocal(server, '/api/nonexistent');
    expect(res404.headers['x-content-type-options']).toBe('nosniff');
    expect(res404.headers['cache-control']).toBe('no-store');

    const res403 = await server.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'evil.example' },
    });
    expect(res403.headers['x-content-type-options']).toBe('nosniff');
    expect(res403.headers['cache-control']).toBe('no-store');
  });
});

describe('F5: Production inject removal, listen wrapper, and real socket tests', () => {
  it('F5: server.listen supports callback form', async () => {
    const server = buildServer({ port: 4100 });
    await new Promise<void>((resolve, reject) => {
      server.listen({ port: 0 }, (err) => {
        if (err) return reject(err);
        server.close().then(() => resolve()).catch(reject);
      });
    });
  });

  it('F5: server.listen throws on unsupported arguments such as IPC path or non-object', async () => {
    const server = buildServer({ port: 4100 });
    await expect(server.listen({ path: '/tmp/test.sock' } as unknown as { port: number })).rejects.toThrow();
  });

  it('F5: real-socket tests for missing Host, foreign Host, and case-variant valid Host on port 0', async () => {
    const server = buildServer({ port: 4100 });
    await server.listen({ port: 0 });
    const port = (server.server.address() as net.AddressInfo).port;
    expect(port).toBeGreaterThan(0);

    try {
      // 1. Missing Host (HTTP/1.0 request with no Host header) -> 403
      const missingHostRes = await sendRawHttpRequest(
        port,
        'GET /api/health HTTP/1.0\r\n\r\n',
      );
      expect(missingHostRes.statusLine).toContain('403');
      const missingBody = JSON.parse(missingHostRes.body);
      expect(missingBody.error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_HOST);

      // 2. Foreign Host -> 403
      const foreignHostRes = await sendRawHttpRequest(
        port,
        'GET /api/health HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n',
      );
      expect(foreignHostRes.statusLine).toContain('403');
      const foreignBody = JSON.parse(foreignHostRes.body);
      expect(foreignBody.error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_HOST);

      // 3. Case-variant valid Host (HOST: 127.0.0.1:<port>) -> 200
      const validVariantRes = await sendRawHttpRequest(
        port,
        `GET /api/health HTTP/1.1\r\nHOST: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
      );
      expect(validVariantRes.statusLine).toContain('200');
      const validBody = JSON.parse(validVariantRes.body);
      expect(validBody.ok).toBe(true);
    } finally {
      await server.close();
    }
  });
});

describe('F6: Duplicate routes, port resolution, and absolute-form targets', () => {
  it('F6: registerRoute throws on duplicate method and path', () => {
    expect(() => {
      registerRoute({
        method: 'GET',
        path: '/api/health',
        mutating: false,
        handler: async () => ({ ok: true }),
      });
    }).toThrow(/already registered/i);
  });

  it('F6: resolvePort validates port 1-65535 and throws on invalid inputs', () => {
    expect(resolvePort(undefined)).toBe(4100);
    expect(resolvePort('4500')).toBe(4500);
    expect(resolvePort(4500)).toBe(4500);

    expect(() => resolvePort('0')).toThrow(/invalid port/i);
    expect(() => resolvePort('abc')).toThrow(/invalid port/i);
    expect(() => resolvePort('70000')).toThrow(/invalid port/i);
    expect(() => resolvePort('-10')).toThrow(/invalid port/i);
    expect(() => resolvePort('4100.5')).toThrow(/invalid port/i);
  });

  it('F6: rejects absolute-form request target with 400 ApiError', async () => {
    const server = buildServer({ port: 4100 });
    await server.listen({ port: 0 });
    const port = (server.server.address() as net.AddressInfo).port;

    try {
      const res = await sendRawHttpRequest(
        port,
        `GET http://evil.example/api/health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
      );
      expect(res.statusLine).toContain('400');
      const body = JSON.parse(res.body);
      expect(body.error).toBeDefined();
    } finally {
      await server.close();
    }
  });
});

describe('F7: Content-Type parser exact media type application/json', () => {
  const mutatingRoute = {
    method: 'POST' as const,
    path: '/api/f7-ct-test',
    mutating: true,
    handler: async () => ({ status: 'created' }),
  };

  it('accepts application/json with charset parameter', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });
    const res = await injectLocal(server, {
      method: 'POST',
      url: '/api/f7-ct-test',
      headers: {
        'content-type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({ ok: true }),
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects application/jsonp with 403 INVALID_CONTENT_TYPE', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });
    const res = await injectLocal(server, {
      method: 'POST',
      url: '/api/f7-ct-test',
      headers: {
        'content-type': 'application/jsonp',
      },
      body: 'callback({})',
    });
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(GUARD_ERROR_CODES.INVALID_CONTENT_TYPE);
  });

  it('rejects application/json-seq with 403 INVALID_CONTENT_TYPE', async () => {
    const server = buildServer({ port: 4100, extraRoutes: [mutatingRoute] });
    const res = await injectLocal(server, {
      method: 'POST',
      url: '/api/f7-ct-test',
      headers: {
        'content-type': 'application/json-seq',
      },
      body: '{}',
    });
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(GUARD_ERROR_CODES.INVALID_CONTENT_TYPE);
  });
});

describe('scrubUrl and dev origins', () => {
  it('scrubUrl strips entire query for /api/terminal/ paths and scrubs token for others (L5)', () => {
    expect(scrubUrl('/api/terminal/sessions/123/ws?token=abcdef012345')).toBe( // gitleaks:allow (test fixture, not a secret)
      '/api/terminal/sessions/123/ws',
    );
    expect(scrubUrl('/api/terminal/sessions/123/ws?%74oken=abcdef012345')).toBe( // gitleaks:allow (test fixture, not a secret)
      '/api/terminal/sessions/123/ws',
    );
    expect(scrubUrl('/api/terminal/sessions/123/ws?foo=bar&%74oken=abcdef012345&baz=qux')).toBe(
      '/api/terminal/sessions/123/ws',
    );
    expect(scrubUrl('/api/other?token=abcdef012345')).toBe( // gitleaks:allow (test fixture, not a secret)
      '/api/other?token=[REDACTED]',
    );
    expect(scrubUrl('/api/other?%74oken=abcdef012345')).toBe( // gitleaks:allow (test fixture, not a secret)
      '/api/other?%74oken=[REDACTED]',
    );
    expect(scrubUrl('/api/other?%74%6fken=abcdef012345')).toBe( // gitleaks:allow (test fixture, not a secret)
      '/api/other?%74%6fken=[REDACTED]',
    );
    expect(scrubUrl('//api/terminal/sessions/123/ws?%74%6fken=abcdef012345')).toBe( // gitleaks:allow (test fixture, not a secret)
      '//api/terminal/sessions/123/ws',
    );
    expect(scrubUrl('/api/health')).toBe('/api/health');
    expect(scrubUrl(undefined)).toBe('');
  });

  it('scrubUrl decodes parameter names before matching, on any path (Task 14b)', () => {
    expect(scrubUrl('/api/other?%74%6fken=SECRET')).toBe('/api/other?%74%6fken=[REDACTED]');
    expect(scrubUrl('/api/other?%54OKEN=SECRET&a=1')).toBe('/api/other?%54OKEN=[REDACTED]&a=1');
    expect(scrubUrl('/x?a=1&%74ok%65n=SECRET')).toBe('/x?a=1&%74ok%65n=[REDACTED]');
    expect(scrubUrl('//api/terminal/sessions/123/ws?%74%6fken=SECRET')).toBe(
      '//api/terminal/sessions/123/ws',
    );
    expect(scrubUrl('/%61pi/terminal/sessions/123/ws?%74%6fken=SECRET')).not.toContain('SECRET');
    expect(scrubUrl('/api/other?bad=%E0%A4%A&%74%6fken=SECRET')).not.toContain('SECRET');
    expect(scrubUrl('/api/other?tokenish=keep')).toBe('/api/other?tokenish=keep');
  });

  it('isAllowedOrigin refuses dev origins when the flag is off (L-dev)', () => {
    expect(isAllowedOrigin('http://localhost:5273', 4100, false)).toBe(false);
    expect(isAllowedOrigin('http://127.0.0.1:5273', 4100, false)).toBe(false);
    expect(isAllowedOrigin('http://127.0.0.1:4100', 4100, false)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5273', 4100, true)).toBe(true);
  });

  it('resolveAllowDevOrigins derives the flag from NODE_ENV or an explicit variable (L-dev)', () => {
    expect(resolveAllowDevOrigins({ NODE_ENV: 'production' })).toBe(false);
    expect(resolveAllowDevOrigins({ NODE_ENV: 'development' })).toBe(true);
    expect(resolveAllowDevOrigins({})).toBe(true);
    expect(resolveAllowDevOrigins({ NODE_ENV: 'development', NET_DOJO_ALLOW_DEV_ORIGINS: '1' })).toBe(true);
    expect(resolveAllowDevOrigins({ NET_DOJO_ALLOW_DEV_ORIGINS: 'true' })).toBe(true);
    expect(resolveAllowDevOrigins({ NODE_ENV: 'development', NET_DOJO_ALLOW_DEV_ORIGINS: '0' })).toBe(false);
  });

  it('T21F1 M1: NODE_ENV=production refuses dev origins whatever NET_DOJO_ALLOW_DEV_ORIGINS says', () => {
    for (const flag of [undefined, '1', 'true', 'TRUE', ' 1 ', '0', 'false', 'yes', '']) {
      expect(
        resolveAllowDevOrigins({ NODE_ENV: 'production', NET_DOJO_ALLOW_DEV_ORIGINS: flag }),
        `flag=${String(flag)}`
      ).toBe(false);
    }
    expect(resolveAllowDevOrigins({ NODE_ENV: ' Production ', NET_DOJO_ALLOW_DEV_ORIGINS: '1' })).toBe(false);
  });

  it('T21F1 M1: outside production the flag keeps its current behaviour', () => {
    expect(resolveAllowDevOrigins({ NODE_ENV: 'development' })).toBe(true);
    expect(resolveAllowDevOrigins({ NODE_ENV: 'test' })).toBe(true);
    expect(resolveAllowDevOrigins({})).toBe(true);
    expect(resolveAllowDevOrigins({ NODE_ENV: 'test', NET_DOJO_ALLOW_DEV_ORIGINS: 'false' })).toBe(false);
    expect(resolveAllowDevOrigins({ NODE_ENV: 'test', NET_DOJO_ALLOW_DEV_ORIGINS: '1' })).toBe(true);
  });

  it('T21F1 M1: a production server built from the process environment refuses the dev origin', async () => {
    const saved = { n: process.env.NODE_ENV, f: process.env.NET_DOJO_ALLOW_DEV_ORIGINS };
    process.env.NODE_ENV = 'production';
    process.env.NET_DOJO_ALLOW_DEV_ORIGINS = '1';
    const route = {
      method: 'POST' as const,
      path: '/api/test-m1',
      mutating: true,
      handler: async () => ({ ok: true }),
    };
    try {
      const server = buildServer({ port: 4100, extraRoutes: [route] });
      const res = await injectLocal(server, {
        method: 'POST',
        url: '/api/test-m1',
        headers: { host: '127.0.0.1:4100', origin: 'http://localhost:5273' },
      });
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body).error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_ORIGIN);
      await server.close();
    } finally {
      if (saved.n === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = saved.n;
      if (saved.f === undefined) delete process.env.NET_DOJO_ALLOW_DEV_ORIGINS; else process.env.NET_DOJO_ALLOW_DEV_ORIGINS = saved.f;
    }
  });

  it('buildServer with allowDevOrigins false refuses the dev origin on HTTP (L-dev)', async () => {
    const mutatingRoute = {
      method: 'POST' as const,
      path: '/api/test-ldev',
      mutating: true,
      handler: async () => ({ ok: true }),
    };
    const off = buildServer({ port: 4100, extraRoutes: [mutatingRoute], allowDevOrigins: false });
    const offRes = await injectLocal(off, {
      method: 'POST',
      url: '/api/test-ldev',
      headers: { host: '127.0.0.1:4100', origin: 'http://localhost:5273' },
    });
    expect(offRes.statusCode).toBe(403);
    expect(JSON.parse(offRes.body).error.code).toBe(GUARD_ERROR_CODES.FORBIDDEN_ORIGIN);
    await off.close();

    const on = buildServer({ port: 4100, extraRoutes: [mutatingRoute], allowDevOrigins: true });
    const onRes = await injectLocal(on, {
      method: 'POST',
      url: '/api/test-ldev',
      headers: { host: '127.0.0.1:4100', origin: 'http://localhost:5273' },
    });
    expect(onRes.statusCode).toBe(200);
    await on.close();

  });
});
