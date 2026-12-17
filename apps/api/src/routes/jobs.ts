import { z } from 'zod';
import { ERROR_CODES, JobId, JobSummary } from '@net-dojo/shared';
import { getJobSummary, streamJobEvents } from '../jobs/index.js';
import { createApiError } from '../server/errors.js';
import type { RouteDefinition } from './registry.js';

export const MAX_JOB_SSE_STREAMS = 8;

let activeStreams = 0;

export function getActiveJobSseStreams(): number {
  return activeStreams;
}

export function _resetJobSseStreamsForTesting(): void {
  activeStreams = 0;
}

const JobIdParams = z.strictObject({
  id: JobId,
});
type JobIdParams = z.infer<typeof JobIdParams>;

const JobEventsQuery = z.strictObject({
  after: z
    .string()
    .regex(/^(0|[1-9]\d*)$/, 'after must be a non-negative integer')
    .optional(),
});
type JobEventsQuery = z.infer<typeof JobEventsQuery>;

export const getJobRoute: RouteDefinition<JobIdParams, unknown, unknown, unknown> = {
  method: 'GET',
  path: '/api/jobs/:id',
  mutating: false,
  schemas: {
    params: JobIdParams,
    response: JobSummary,
  },
  handler: async (req, reply) => {
    const summary = getJobSummary(req.params.id);
    if (!summary) {
      return reply
        .code(404)
        .send(createApiError(ERROR_CODES.NOT_FOUND, `Job "${req.params.id}" not found`));
    }
    return summary;
  },
};

export const getJobEventsRoute: RouteDefinition<JobIdParams, JobEventsQuery, unknown, unknown> = {
  method: 'GET',
  path: '/api/jobs/:id/events',
  mutating: false,
  schemas: {
    params: JobIdParams,
    query: JobEventsQuery,
  },
  handler: async (req, reply) => {
    let after: number | undefined;
    if (req.query.after !== undefined) {
      const parsed = Number(req.query.after);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        return reply
          .code(400)
          .send(createApiError(ERROR_CODES.VALIDATION_FAILED, 'after must be a non-negative integer'));
      }
      after = parsed;
    }

    if (activeStreams >= MAX_JOB_SSE_STREAMS) {
      return reply
        .code(429)
        .send(createApiError(ERROR_CODES.BAD_REQUEST, 'Too many concurrent job event streams'));
    }

    activeStreams++;
    let decremented = false;
    const release = () => {
      if (!decremented) {
        decremented = true;
        activeStreams = Math.max(0, activeStreams - 1);
      }
    };

    const started = streamJobEvents({
      jobId: req.params.id,
      req,
      reply,
      after,
      onClose: release,
    });

    if (!started) {
      release();
      return reply
        .code(404)
        .send(createApiError(ERROR_CODES.NOT_FOUND, `Job "${req.params.id}" not found`));
    }

    return reply;
  },
};
