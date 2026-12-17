import type { FastifyReply, FastifyRequest } from 'fastify';
import { getJob, subscribe } from './manager.js';
import type { JobEvent, JobEventKind, JobSubscription } from './types.js';

export interface StreamJobEventsOptions {
  jobId: string;
  req: FastifyRequest;
  reply: FastifyReply;
  after?: number;
  heartbeatMs?: number;
  idleLimitMs?: number;
  onClose?: () => void;
}

const DEFAULT_HEARTBEAT_MS = 15_000;
const DEFAULT_IDLE_LIMIT_MS = 30 * 60 * 1000;

function isTerminalEvent(kind: JobEventKind): boolean {
  return kind === 'done' || kind === 'error';
}

function writeEvent(reply: FastifyReply, event: JobEvent): void {
  reply.raw.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
}

/**
 * Hijacks `reply` and streams a job's events as Server-Sent Events:
 * replays buffered events (optionally after `after`), follows live events,
 * ends on `done` or `error`, and cleans up on client disconnect.
 *
 * Returns `false` (without hijacking) if `jobId` does not exist.
 */
export function streamJobEvents(options: StreamJobEventsOptions): boolean {
  const {
    jobId,
    req,
    reply,
    after,
    heartbeatMs = DEFAULT_HEARTBEAT_MS,
    idleLimitMs = DEFAULT_IDLE_LIMIT_MS,
    onClose,
  } = options;

  const job = getJob(jobId);
  if (!job) {
    return false;
  }

  reply.hijack();
  reply.raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  reply.raw.setHeader('Cache-Control', 'no-store, no-cache, no-transform');
  reply.raw.setHeader('Connection', 'keep-alive');
  reply.raw.setHeader('X-Content-Type-Options', 'nosniff');
  reply.raw.writeHead(200);
  reply.raw.flushHeaders?.();

  let ended = false;
  let sub: JobSubscription | undefined;

  const heartbeatTimer = setInterval(() => {
    if (ended || reply.raw.writableEnded) return;
    reply.raw.write(': heartbeat\n\n');
  }, heartbeatMs);
  heartbeatTimer.unref();

  const idleTimer = setTimeout(() => {
    cleanup();
  }, idleLimitMs);
  idleTimer.unref();

  const cleanup = () => {
    if (ended) return;
    ended = true;
    clearInterval(heartbeatTimer);
    clearTimeout(idleTimer);
    sub?.unsubscribe();
    req.raw.off('close', cleanup);
    reply.raw.off('close', cleanup);
    onClose?.();
    if (!reply.raw.writableEnded) {
      reply.raw.end();
    }
  };

  req.raw.on('close', cleanup);
  reply.raw.on('close', cleanup);

  if (req.raw.destroyed || reply.raw.writableEnded) {
    cleanup();
    return true;
  }

  if (job.state !== 'running') {
    const hasEventsAfter =
      after === undefined
        ? job.events.length > 0
        : job.events.some((e) => e.seq > after);

    if (!hasEventsAfter) {
      const terminalKind: JobEventKind = job.state === 'failed' ? 'error' : 'done';
      const lastEvent = job.events[job.events.length - 1];
      const terminalEvent: JobEvent = {
        jobId: job.id,
        seq: lastEvent ? lastEvent.seq + 1 : 0,
        kind: terminalKind,
        text:
          job.error ??
          (job.state === 'succeeded'
            ? 'Job completed successfully'
            : `Job ${job.state}`),
      };
      writeEvent(reply, terminalEvent);
      cleanup();
      return true;
    }
  }

  const onEvent = (event: JobEvent) => {
    if (ended || reply.raw.writableEnded) return;
    writeEvent(reply, event);
    if (isTerminalEvent(event.kind)) {
      cleanup();
    }
  };

  try {
    sub = subscribe(jobId, onEvent, after);
    for (const event of sub.replay) {
      if (ended || reply.raw.writableEnded) break;
      writeEvent(reply, event);
      if (isTerminalEvent(event.kind)) {
        cleanup();
        break;
      }
    }
    if (job.state !== 'running' && !ended) {
      cleanup();
    }
  } catch {
    cleanup();
  }

  return true;
}
