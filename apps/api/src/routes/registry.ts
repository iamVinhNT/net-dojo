import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeAny } from 'zod';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RouteSchemas {
  params?: ZodTypeAny;
  query?: ZodTypeAny;
  body?: ZodTypeAny;
  response?: ZodTypeAny;
}

export interface RouteDefinition<
  TParams = unknown,
  TQuery = unknown,
  TBody = unknown,
  TReply = unknown,
> {
  method: HttpMethod;
  path: string;
  mutating: boolean;
  schemas?: RouteSchemas;
  handler: (
    req: FastifyRequest<{
      Params: TParams;
      Querystring: TQuery;
      Body: TBody;
    }>,
    reply: FastifyReply,
  ) => Promise<TReply> | TReply;
}

export interface RouteEntry {
  method: HttpMethod;
  path: string;
  mutating: boolean;
}

const routesRegistry: RouteDefinition<never, never, never, never>[] = [];

/**
 * Register a route with the global route registry.
 * Each route must specify method, path, mutating flag, and handler.
 * F1: Throws if method is not GET/HEAD and mutating is false.
 * F6: Throws on duplicate method and path.
 */
export function registerRoute<
  TParams = unknown,
  TQuery = unknown,
  TBody = unknown,
  TReply = unknown,
>(
  route: RouteDefinition<TParams, TQuery, TBody, TReply>,
): RouteDefinition<TParams, TQuery, TBody, TReply> {
  const methodUpper = route.method.toUpperCase();

  // F1: Non-GET and non-HEAD routes must declare mutating: true
  if (methodUpper !== 'GET' && methodUpper !== 'HEAD' && !route.mutating) {
    throw new Error(
      `Route ${route.method} ${route.path} must declare mutating: true`,
    );
  }

  // F6: Prevent duplicate route registration of same method and path
  const existing = routesRegistry.find(
    (r) => r.method === route.method && r.path === route.path,
  );
  if (existing) {
    throw new Error(
      `Route ${route.method} ${route.path} is already registered`,
    );
  }

  routesRegistry.push(
    route as unknown as RouteDefinition<never, never, never, never>,
  );
  return route;
}

/**
 * List all registered routes with method, path, and mutating flag.
 */
export function listRoutes(): RouteEntry[] {
  return routesRegistry.map((r) => ({
    method: r.method,
    path: r.path,
    mutating: r.mutating,
  }));
}

/**
 * Returns read-only array of all registered route definitions.
 */
export function getRegisteredRoutes(): ReadonlyArray<
  RouteDefinition<unknown, unknown, unknown, unknown>
> {
  return routesRegistry as unknown as ReadonlyArray<
    RouteDefinition<unknown, unknown, unknown, unknown>
  >;
}
