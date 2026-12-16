import { z } from 'zod';
import { CreateTerminalSessionRequest } from '@net-dojo/shared';
import { LabRuntimeError } from '../labs/runtime/index.js';
import { createApiError } from '../server/errors.js';
import {
  listSessions,
  startSession,
  stopSession,
  TerminalError,
} from '../terminal/index.js';
import type { RouteDefinition } from './registry.js';

const TerminalSessionParamsSchema = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{12,64}$/, 'Invalid session id format'),
});
type TerminalSessionParams = z.infer<typeof TerminalSessionParamsSchema>;

export const postTerminalSessionRoute: RouteDefinition<
  unknown,
  unknown,
  CreateTerminalSessionRequest,
  unknown
> = {
  method: 'POST',
  path: '/api/terminal/sessions',
  mutating: true,
  schemas: {
    body: CreateTerminalSessionRequest,
  },
  handler: async (req, reply) => {
    try {
      const session = await startSession(req.body.env, req.body.node);
      return reply.code(201).send({
        id: session.id,
        env: session.env,
        node: session.node,
        token: session.token,
        createdAt: session.createdAt,
      });
    } catch (err) {
      if (err instanceof TerminalError || err instanceof LabRuntimeError) {
        return reply
          .code(err.statusCode)
          .send(createApiError(err.code, err.message));
      }
      throw err;
    }
  },
};

export const getTerminalSessionsRoute: RouteDefinition<
  unknown,
  unknown,
  unknown,
  unknown
> = {
  method: 'GET',
  path: '/api/terminal/sessions',
  mutating: false,
  handler: async (_req, reply) => {
    return reply.code(200).send(listSessions());
  },
};

export const deleteTerminalSessionRoute: RouteDefinition<
  TerminalSessionParams,
  unknown,
  unknown,
  unknown
> = {
  method: 'DELETE',
  path: '/api/terminal/sessions/:id',
  mutating: true,
  schemas: {
    params: TerminalSessionParamsSchema,
  },
  handler: async (req, reply) => {
    try {
      await stopSession(req.params.id);
      return reply.code(200).send({ ok: true });
    } catch (err) {
      if (err instanceof TerminalError) {
        return reply
          .code(err.statusCode)
          .send(createApiError(err.code, err.message));
      }
      throw err;
    }
  },
};

const TerminalWsQuerySchema = z
  .object({
    token: z.string().min(1, 'Token query parameter is required'),
  })
  .passthrough();

export const getTerminalWsRoute: RouteDefinition<
  TerminalSessionParams,
  z.infer<typeof TerminalWsQuerySchema>,
  unknown,
  unknown
> = {
  method: 'GET',
  path: '/api/terminal/sessions/:id/ws',
  mutating: false,
  schemas: {
    params: TerminalSessionParamsSchema,
    query: TerminalWsQuerySchema,
  },
  handler: async (_req, reply) => {
    return reply
      .code(426)
      .header('Upgrade', 'websocket')
      .send(createApiError('UPGRADE_REQUIRED', 'Upgrade to WebSocket required'));
  },
};
