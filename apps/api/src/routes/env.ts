import { z } from 'zod';
import { DeleteEnvResponse, ERROR_CODES, EnvName, EnvStatusResponse, type EnvState } from '@net-dojo/shared';
import { deleteDind, dindState } from '../env/dind.js';
import { deleteSandbox, sandboxState } from '../env/sandbox.js';
import { LabRuntimeError, getLabRuntime, withSandboxLock } from '../labs/runtime/index.js';
import { closeDindSessions, closeSandboxSessions } from '../terminal/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';
import { examGateOpen } from './exam.js';

const ABSENT_ENV: EnvState = {
  state: 'absent',
  imageTag: null,
  startedAt: null,
};

async function safeEnvState(fn: () => Promise<EnvState>): Promise<EnvState> {
  try {
    return await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      state: 'error',
      imageTag: null,
      startedAt: null,
      error: message.slice(0, 2000) || 'Environment check failed',
    };
  }
}

export const getEnvRoute: RouteDefinition<unknown, unknown, unknown, EnvStatusResponse> = {
  method: 'GET',
  path: '/api/env',
  mutating: false,
  schemas: {
    response: EnvStatusResponse,
  },
  handler: async () => {
    const [sandbox, dind] = await Promise.all([
      safeEnvState(() => sandboxState()),
      safeEnvState(() => dindState()),
    ]);
    return {
      sandbox,
      dind,
      k8s: { ...ABSENT_ENV },
    };
  },
};

const EnvParams = z.strictObject({
  env: EnvName,
});
type EnvParams = z.infer<typeof EnvParams>;

async function deleteSandboxEnv(): Promise<void> {
  await withSandboxLock(async () => {
    try {
      await closeSandboxSessions();
      await deleteSandbox();
    } finally {
      getLabRuntime().onSandboxDeleted();
    }
  });
}

async function deleteDindEnv(): Promise<void> {
  await withSandboxLock(async () => {
    try {
      await closeDindSessions();
      await deleteDind();
    } finally {
      getLabRuntime().onDindDeleted();
    }
  });
}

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
    if (env === 'k8s') {
      return reply
        .code(404)
        .send(createApiError(ERROR_CODES.NOT_FOUND, `Environment "${env}" is not supported yet`));
    }
    if (!examGateOpen(reply)) return reply;
    try {
      if (env === 'sandbox') {
        await deleteSandboxEnv();
      } else {
        await deleteDindEnv();
      }
    } catch (err) {
      if (err instanceof LabRuntimeError) {
        return reply.code(err.statusCode).send(createApiError(err.code, err.message));
      }
      throw err;
    }
    return { ok: true as const, env };
  },
};
