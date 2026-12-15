import type { FastifyInstance, InjectOptions } from 'fastify';

export type InjectResult = Awaited<ReturnType<FastifyInstance['inject']>>;

/**
 * Test helper that wraps server.inject to provide a default Host header (127.0.0.1:${port})
 * when no Host or host header is explicitly provided by the caller.
 * Preserves caller-specified Host headers (including case variants and foreign hosts).
 */
export async function injectLocal(
  server: FastifyInstance,
  opts: string | InjectOptions,
  port = 4100,
): Promise<InjectResult> {
  const options: InjectOptions = typeof opts === 'string' ? { url: opts } : { ...opts };
  const headers = { ...((options.headers as Record<string, string>) || {}) };

  // Case-insensitively check if Host header is already present
  const hasHostHeader = Object.keys(headers).some(
    (key) => key.toLowerCase() === 'host',
  );

  if (!hasHostHeader) {
    headers.host = `127.0.0.1:${port}`;
  }

  return server.inject({
    ...options,
    headers,
  });
}
