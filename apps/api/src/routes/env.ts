import { z } from 'zod';
import { ERROR_CODES, EnvName } from '@net-dojo/shared';
import { deleteSandbox, sandboxState, type SandboxState } from '../env/sandbox.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';

export interface EnvStatusResponse {
  sandbox: SandboxState;
  dind: SandboxState;
  k8s: SandboxState;
}

const ABSENT_ENV: SandboxState = {
  state: 'absent',
  imageTag: null,
  startedAt: null,
};

export const getEnvRoute: RouteDefinition<unknown, unknown, unknown, EnvStatusResponse> = {
  method: 'GET',
  path: '/api/env',
  mutating: false,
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
  },
  handler: async (req, reply) => {
    const { env } = req.params;
    if (env !== 'sandbox') {
      return reply
        .code(404)
        .send(createApiError(ERROR_CODES.NOT_FOUND, `Environment "${env}" is not supported yet`));
    }
    await deleteSandbox();
    return { ok: true, env };
  },
};
