import fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
  type FastifyRequest,
  type FastifyReply,
} from 'fastify';
import { getRegisteredRoutes, type RouteDefinition } from '../routes/registry.js';
// Ensure the app routes are registered
import '../routes/index.js';
import {
  GUARD_ERROR_CODES,
  API_ERROR_CODES,
  createApiError,
} from './errors.js';
import {
  isAllowedHost,
  isAllowedOrigin,
  isAllowedSecFetchSite,
  isAllowedContentType,
  isTerminalPath,
  requestHasBody,
  scrubUrl,
  resolveAllowDevOrigins,
} from './guards.js';
import { validateWithSchema } from './validation.js';
import { initLabCatalog, isLabCacheInitialized } from '../labs/loader/index.js';
import { setDefaultOnBeforeSandboxRecreate, setDefaultOnSandboxRecreated } from '../labs/runtime/service.js';
import {
  attachTerminalUpgradeHandler,
  clearReservedPortsForEnv,
  closeAllSessions,
  shutdownTerminal,
} from '../terminal/index.js';

export interface ServerOptions {
  host?: string;
  port?: number;
  logger?: FastifyServerOptions['logger'];
  extraRoutes?: ReadonlyArray<RouteDefinition<unknown, unknown, unknown, unknown>>;
  /**
   * Accept the Vite dev origins on guarded HTTP routes.
   * Defaults to resolveAllowDevOrigins() (off when NODE_ENV=production).
   */
  allowDevOrigins?: boolean;
}

export const DEFAULT_PORT = 4100;
export const ALLOWED_HOST = '127.0.0.1';

/**
 * F6: Resolves the port from an input or NET_DOJO_API_PORT environment variable.
 * Must be an integer between 1 and 65535.
 * If allowZero is true, port 0 is permitted (e.g. For ephemeral ports in tests).
 */
export function resolvePort(portInput?: unknown, allowZero = false): number {
  const raw = portInput !== undefined ? portInput : process.env.NET_DOJO_API_PORT;
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_PORT;
  }
  const parsed = typeof raw === 'number' ? raw : Number(String(raw).trim());
  const minPort = allowZero ? 0 : 1;
  if (!Number.isInteger(parsed) || parsed < minPort || parsed > 65535) {
    throw new Error(
      `Invalid port "${String(raw)}": must be an integer between 1 and 65535`,
    );
  }
  return parsed;
}

interface ErrorWithStatus {
  statusCode?: number;
  code?: string;
  message: string;
}

function isErrorWithStatus(err: unknown): err is ErrorWithStatus {
  return typeof err === 'object' && err !== null && 'message' in err;
}

/**
 * Builds the Net Dojo local API Fastify server instance.
 * Host is strictly 127.0.0.1 and cannot be configured to anything else.
 */
export function buildServer(options?: ServerOptions): FastifyInstance {
  if (options?.host && options.host !== ALLOWED_HOST) {
    throw new Error(`API server can only bind to ${ALLOWED_HOST}`);
  }

  const port = options?.port !== undefined
    ? resolvePort(options.port, true)
    : resolvePort(process.env.NET_DOJO_API_PORT);

  // L-dev: decided once per server instance and used by every Origin check below.
  const allowDevOrigins = options?.allowDevOrigins ?? resolveAllowDevOrigins();

  // effectivePort tracks the dynamic listening port (e.g. When port 0 is used in tests)
  let effectivePort = port;

  const server = fastify({
    bodyLimit: 1024 * 1024, // 1 MiB body limit
    // F4: Custom frameworkErrors handler to enforce Host check and return ApiError without echoing input
    frameworkErrors: (error, request, reply) => {
      const rep = reply as FastifyReply;
      // 1. Host check runs first
      const hostHeader = request.headers.host;
      if (!isAllowedHost(hostHeader, effectivePort)) {
        rep.header('X-Content-Type-Options', 'nosniff');
        rep.header('Cache-Control', 'no-store');
        rep
          .code(403)
          .send(
            createApiError(
              GUARD_ERROR_CODES.FORBIDDEN_HOST,
              'Forbidden: invalid Host header',
            ),
          );
        return;
      }

      // 2. Return 400 ApiError without echoing input
      request.log.info({ err: error }, 'Fastify framework error');
      const statusCode = error.statusCode && error.statusCode >= 400 && error.statusCode < 500
        ? error.statusCode
        : 400;
      rep.header('X-Content-Type-Options', 'nosniff');
      rep.header('Cache-Control', 'no-store');
      rep
        .code(statusCode)
        .send(
          createApiError(
            API_ERROR_CODES.BAD_REQUEST,
            'Bad request: invalid request format',
          ),
        );
    },
    logger: options?.logger ?? {
      level: 'info',
      serializers: {
        req(req) {
          return {
            method: req.method,
            url: scrubUrl(req.url),
            hostname: req.hostname,
          };
        },
        res(res) {
          return {
            statusCode: res.statusCode,
          };
        },
      },
    },
  });

  if (!isLabCacheInitialized()) {
    const { error } = initLabCatalog();
    if (error) {
      for (const prob of error.problems) {
        server.log.error(
          { file: prob.file, field: prob.field, message: prob.message },
          'Lab validation error',
        );
      }
    }
  }

  // Hook 1: onRequest guard — Absolute-form target check and Host header check for EVERY request
  server.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    // F6: Reject absolute-form request targets (target must start with '/')
    const rawUrl = request.raw.url ?? request.url;
    if (!rawUrl || !rawUrl.startsWith('/')) {
      reply
        .code(400)
        .send(
          createApiError(
            API_ERROR_CODES.BAD_REQUEST,
            'Bad request: absolute-form request target not allowed',
          ),
        );
      return reply;
    }

    // Host header check
    const hostHeader = request.headers.host;
    if (!isAllowedHost(hostHeader, effectivePort)) {
      reply
        .code(403)
        .send(
          createApiError(
            GUARD_ERROR_CODES.FORBIDDEN_HOST,
            'Forbidden: invalid Host header',
          ),
        );
      return reply;
    }
  });

  // Hook 2: preParsing guard — Mutating & non-GET routes security checks (F1, F2, F3, F7)
  server.addHook(
    'preParsing',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const configMutating = Boolean(
        request.routeOptions?.config &&
          (request.routeOptions.config as { mutating?: boolean }).mutating,
      );
      const method = request.method.toUpperCase();
      // F1/AC14: guards apply to every non-GET/HEAD route, mutating: true routes, and all /api/terminal/* routes
      const isGuarded = configMutating || (method !== 'GET' && method !== 'HEAD') || isTerminalPath(request.url);

      if (isGuarded) {
        // F2/F3 Guard: Sec-Fetch-Site (pass only same-origin or none; reject same-site or cross-site)
        const secFetchSite = request.headers['sec-fetch-site'];
        const secFetchSiteStr = Array.isArray(secFetchSite)
          ? secFetchSite[0]
          : secFetchSite;
        if (!isAllowedSecFetchSite(secFetchSiteStr)) {
          reply
            .code(403)
            .send(
              createApiError(
                GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE,
                'Forbidden: cross-site request rejected',
              ),
            );
          return reply;
        }

        // F2 Guard: Origin header (must match allowed server or Vite origin if present)
        const origin = request.headers.origin;
        const originStr = Array.isArray(origin) ? origin[0] : origin;
        if (originStr !== undefined && !isAllowedOrigin(originStr, effectivePort, allowDevOrigins)) {
          reply
            .code(403)
            .send(
              createApiError(
                GUARD_ERROR_CODES.FORBIDDEN_ORIGIN,
                'Forbidden: origin not allowed',
              ),
            );
          return reply;
        }

        // F7 Guard: Content-Type (must be application/json or request has no body)
        const contentType = request.headers['content-type'];
        const contentTypeStr = Array.isArray(contentType)
          ? contentType[0]
          : contentType;
        const hasBody = requestHasBody(request.headers);
        if (!isAllowedContentType(contentTypeStr, hasBody)) {
          reply
            .code(403)
            .send(
              createApiError(
                GUARD_ERROR_CODES.INVALID_CONTENT_TYPE,
                'Mutating routes require application/json content type',
              ),
            );
          return reply;
        }
      }
    },
  );

  // Hook 3: onSend — F4: Add X-Content-Type-Options: nosniff and Cache-Control: no-store to every response
  server.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'no-store');
    return payload;
  });

  // F4: Custom Not Found (404) Handler without echoing URL
  server.setNotFoundHandler((request, reply) => {
    request.log.info({ method: request.method, url: scrubUrl(request.url) }, 'Route not found');
    reply
      .code(404)
      .send(
        createApiError(
          API_ERROR_CODES.NOT_FOUND,
          'Route not found',
        ),
      );
  });

  // F4: Custom Error Handler without echoing raw Fastify messages or input
  server.setErrorHandler((error, request, reply) => {
    if (isErrorWithStatus(error)) {
      // Fastify payload too large (413)
      if (error.statusCode === 413 || error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        reply
          .code(413)
          .send(
            createApiError(
              API_ERROR_CODES.PAYLOAD_TOO_LARGE,
              'Payload exceeds limit of 1 MiB',
            ),
          );
        return;
      }

      // Fastify invalid JSON syntax (400)
      if (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY') {
        reply
          .code(400)
          .send(
            createApiError(
              API_ERROR_CODES.VALIDATION_FAILED,
              'Invalid JSON payload',
            ),
          );
        return;
      }

      // Client errors (<500): log internally and send generic safe message
      if (error.statusCode && error.statusCode < 500) {
        request.log.info({ err: error }, 'Client error');
        reply.code(error.statusCode).send(
          createApiError(
            error.code ?? API_ERROR_CODES.BAD_REQUEST,
            'Bad request',
          ),
        );
        return;
      }
    }

    // Unhandled 500 server error — log internally without exposing stack or paths to client
    server.log.error(error);
    reply
      .code(500)
      .send(
        createApiError(
          API_ERROR_CODES.INTERNAL_ERROR,
          'Internal server error',
        ),
      );
  });

  // Register routes helper
  function attachRoute(route: RouteDefinition<unknown, unknown, unknown, unknown>) {
    const methodUpper = route.method.toUpperCase();
    if (methodUpper !== 'GET' && methodUpper !== 'HEAD' && !route.mutating) {
      throw new Error(`Route ${route.method} ${route.path} must declare mutating: true`);
    }

    server.route({
      method: route.method,
      url: route.path,
      config: {
        mutating: route.mutating,
      },
      preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
        // Validate route params
        if (route.schemas?.params) {
          const res = validateWithSchema(route.schemas.params, req.params, 'params');
          if (!res.success) {
            reply
              .code(400)
              .send(
                createApiError(
                  API_ERROR_CODES.VALIDATION_FAILED,
                  `Validation failed for "${res.fieldName}": ${res.errorMessage}`,
                ),
              );
            return reply;
          }
          req.params = res.data;
        }

        // Validate query params
        if (route.schemas?.query) {
          const res = validateWithSchema(route.schemas.query, req.query, 'query');
          if (!res.success) {
            reply
              .code(400)
              .send(
                createApiError(
                  API_ERROR_CODES.VALIDATION_FAILED,
                  `Validation failed for "${res.fieldName}": ${res.errorMessage}`,
                ),
              );
            return reply;
          }
          req.query = res.data;
        }

        // Validate body
        if (route.schemas?.body) {
          const res = validateWithSchema(route.schemas.body, req.body, 'body');
          if (!res.success) {
            reply
              .code(400)
              .send(
                createApiError(
                  API_ERROR_CODES.VALIDATION_FAILED,
                  `Validation failed for "${res.fieldName}": ${res.errorMessage}`,
                ),
              );
            return reply;
          }
          req.body = res.data;
        }
      },
      handler: async (req: FastifyRequest, reply: FastifyReply) => {
        return route.handler(
          req as unknown as Parameters<typeof route.handler>[0],
          reply,
        );
      },
    });
  }

  // Register all routes from registry
  for (const route of getRegisteredRoutes()) {
    attachRoute(route);
  }

  // Register any extra test routes provided in options
  if (options?.extraRoutes) {
    for (const route of options.extraRoutes) {
      attachRoute(route);
    }
  }

  setDefaultOnBeforeSandboxRecreate(() => closeAllSessions());
  setDefaultOnSandboxRecreated(() => clearReservedPortsForEnv('sandbox'));
  attachTerminalUpgradeHandler(server.server, { allowDevOrigins });
  server.addHook('onClose', async () => {
    await shutdownTerminal();
  });

  // F5: Wrap server.listen correctly: enforce 127.0.0.1, support callbacks, update effectivePort, throw on unhandled args
  const originalListen = server.listen.bind(server);

  server.addHook('onListen', async () => {
    const addr = server.server.address();
    if (addr && typeof addr === 'object' && 'port' in addr) {
      effectivePort = addr.port;
    }
  });

  server.listen = ((...args: unknown[]) => {
    const firstArg = args[0];

    const reportError = (err: Error, cb?: (err: Error | null, address: string) => void) => {
      if (cb) {
        cb(err, '');
        return;
      }
      return Promise.reject(err);
    };

    // Case 1: server.listen(callback)
    if (typeof firstArg === 'function') {
      const cb = firstArg as (err: Error | null, address: string) => void;
      return originalListen({ host: ALLOWED_HOST, port }, (err, address) => {
        if (!err) {
          const addr = server.server.address();
          if (addr && typeof addr === 'object' && 'port' in addr) {
            effectivePort = addr.port;
          }
        }
        cb(err, address);
      });
    }

    // Case 2: server.listen(opts, callback?)
    if (typeof firstArg === 'object' && firstArg !== null) {
      const listenOpts = firstArg as Record<string, unknown>;
      const cb = typeof args[1] === 'function'
        ? (args[1] as (err: Error | null, address: string) => void)
        : undefined;

      if ('host' in listenOpts && listenOpts.host !== undefined && listenOpts.host !== ALLOWED_HOST) {
        return reportError(new Error(`API server can only bind to ${ALLOWED_HOST}`), cb);
      }
      if ('path' in listenOpts && listenOpts.path !== undefined) {
        return reportError(new Error('API server cannot bind to IPC path; must bind to 127.0.0.1'), cb);
      }

      const normalizedOpts = {
        ...listenOpts,
        host: ALLOWED_HOST,
        port: (listenOpts.port as number | undefined) ?? port,
      };

      if (cb) {
        return originalListen(normalizedOpts, (err, address) => {
          if (!err) {
            const addr = server.server.address();
            if (addr && typeof addr === 'object' && 'port' in addr) {
              effectivePort = addr.port;
            }
          }
          cb(err, address);
        });
      }

      return originalListen(normalizedOpts).then((address) => {
        const addr = server.server.address();
        if (addr && typeof addr === 'object' && 'port' in addr) {
          effectivePort = addr.port;
        }
        return address;
      });
    }

    // Case 3: server.listen() with no arguments
    if (firstArg === undefined) {
      return originalListen({ host: ALLOWED_HOST, port }).then((address) => {
        const addr = server.server.address();
        if (addr && typeof addr === 'object' && 'port' in addr) {
          effectivePort = addr.port;
        }
        return address;
      });
    }

    // Any other argument form cannot be honoured safely
    return Promise.reject(
      new Error(
        `Unsupported arguments to server.listen: options object or callback required`,
      ),
    );
  }) as typeof server.listen;

  return server;
}
