import { z } from 'zod';
import { DeleteEnvResponse, ERROR_CODES, EnvName, EnvStatusResponse, type EnvState } from '@net-dojo/shared';
import { deleteSandbox, sandboxState } from '../env/sandbox.js';
import { LabRuntimeError, getLabRuntime, withSandboxLock } from '../labs/runtime/index.js';
import { closeSandboxSessions } from '../terminal/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';
import { examGateOpen } from './exam.js';

const ABSENT_ENV: EnvState = {
  state: 'absent',
  imageTag: null,
  startedAt: null,
};

export const getEnvRoute: RouteDefinition<unknown, unknown, unknown, EnvStatusResponse> = {
  method: 'GET',
  path: '/api/env',
  mutating: false,
  schemas: {
    response: EnvStatusResponse,
  },
  handler: async () => {
    const sandbox = await sandboxState();
    return {
      sandbox,
      dind: { ...ABSENT_ENV },
      k8s: { ...ABSENT_ENV },
    };
  },
};

const EnvParams = z.strictObject({
  env: EnvName,
});
type EnvParams = z.infer<typeof EnvParams>;

export const deleteEnvRoute: RouteDefinition<EnvParams, unknown, unknown, unknown> = {
  method: 'DELETE',
  path: '/api/env/:env',
  mutating: true,
  schemas: {
    params: EnvParams,
    response: DeleteEnvResponse,
  },
  handler: async (req, reply) => {
    const { env } = req.params;
    if (env !== 'sandbox') {
      return reply
        .code(404)
        .send(createApiError(ERROR_CODES.NOT_FOUND, `Environment "${env}" is not supported yet`));
    }
    if (!examGateOpen(reply)) return reply;
    try {
      await withSandboxLock(async () => {
        try {
          await closeSandboxSessions();
          await deleteSandbox();
        } finally {
          getLabRuntime().onSandboxDeleted();
        }
      });
    } catch (err) {
      if (err instanceof LabRuntimeError) {
        return reply.code(err.statusCode).send(createApiError(err.code, err.message));
      }
      throw err;
    }
    return { ok: true as const, env };
  },
};
