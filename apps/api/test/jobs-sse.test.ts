import Fastify, { type FastifyInstance } from 'fastify';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { JobEvent } from '@net-dojo/shared';
import {
  startJob,
  streamJobEvents,
  shutdownJobs,
  resetJobManager,
} from '../src/jobs/index.js';

function parseSsePayloads(raw: string): JobEvent[] {
  const events: JobEvent[] = [];
  for (const chunk of raw.split('\n\n')) {
    const trimmed = chunk.trim();
    if (!trimmed || trimmed.startsWith(':')) continue;
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('data: ')) {
        const parsed = JobEvent.parse(JSON.parse(line.slice(6)));
        events.push(parsed);
      }
    }
  }
  return events;
}

describe('Job SSE helper', () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let closeCallbackCount = 0;

  beforeEach(async () => {
    resetJobManager();
    closeCallbackCount = 0;
    app = Fastify();

    app.get<{
      Params: { id: string };
      Querystring: { after?: string };
    }>('/test/jobs/:id/events', async (req, reply) => {
      const afterRaw = req.query.after;
      const after = afterRaw !== undefined ? Number(afterRaw) : undefined;
      const started = streamJobEvents({
        jobId: req.params.id,
        req,
        reply,
        after: Number.isFinite(after) ? after : undefined,
        heartbeatMs: 50,
        onClose: () => {
          closeCallbackCount++;
        },
      });
      if (!started) {
        return reply.code(404).send({ error: 'not found' });
      }
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Expected TCP address');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await shutdownJobs(100);
    resetJobManager();
    await app.close();
  });

  it('returns false without hijacking when jobId does not exist', async () => {
    const res = await fetch(`${baseUrl}/test/jobs/00000000-0000-0000-0000-000000000000/events`);
    expect(res.status).toBe(404);
  });

  it('replays buffered events, streams live events, and ends on done', async () => {
    let emitSecond!: () => void;
    let finish!: () => void;

    const job = startJob('k8s:create', 'Create cluster', async (ctx) => {
      ctx.emitStatus('Creating network');
      ctx.emitLine('network net-dojo-kind created');
      await new Promise<void>((resolve) => {
        emitSecond = () => {
          ctx.emitStatus('Creating cluster');
          ctx.emitLine('node control-plane ready');
        };
        finish = resolve;
      });
    });

    const res = await fetch(`${baseUrl}/test/jobs/${job.id}/events`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    // Wait briefly so subscription is attached, then emit live events and finish
    await new Promise((r) => setTimeout(r, 20));
    emitSecond();
    finish();
    await job.promise;

    const body = await res.text();
    expect(body).toContain('id: 0\ndata: ');
    expect(body).toContain('id: 2\ndata: ');
    const events = parseSsePayloads(body);

    expect(events.map((e) => e.kind)).toEqual([
      'status',
      'line',
      'status',
      'line',
      'done',
    ]);
    expect(events.map((e) => e.text)).toEqual([
      'Creating network',
      'network net-dojo-kind created',
      'Creating cluster',
      'node control-plane ready',
      'Job completed successfully',
    ]);
    expect(closeCallbackCount).toBe(1);
  });

  it('ends on error event when job fails', async () => {
    const job = startJob('k8s:create', 'Create cluster', async (ctx) => {
      ctx.emitStatus('Starting');
      ctx.emitLine('pulling image');
      throw new Error('image pull failed');
    });

    await expect(job.promise).rejects.toThrow('image pull failed');

    const res = await fetch(`${baseUrl}/test/jobs/${job.id}/events`);
    expect(res.status).toBe(200);

    const body = await res.text();
    expect(body).toContain('id: 0\ndata: ');
    expect(body).toContain('id: 2\ndata: ');
    const events = parseSsePayloads(body);

    expect(events.map((e) => e.kind)).toEqual(['status', 'line', 'error']);
    expect(events[events.length - 1]?.text).toBe('image pull failed');
    expect(closeCallbackCount).toBe(1);
  });

  it('replays only events after "after" and sends terminal event if nothing newer', async () => {
    const job = startJob('k8s:create', 'Create cluster', async (ctx) => {
      ctx.emitStatus('step 1');
      ctx.emitLine('line 1');
    });
    await job.promise;

    const resPartial = await fetch(`${baseUrl}/test/jobs/${job.id}/events?after=0`);
    const partialEvents = parseSsePayloads(await resPartial.text());
    expect(partialEvents.map((e) => e.seq)).toEqual([1, 2]);
    expect(partialEvents.map((e) => e.kind)).toEqual(['line', 'done']);

    const resPastEnd = await fetch(`${baseUrl}/test/jobs/${job.id}/events?after=99`);
    const pastEndEvents = parseSsePayloads(await resPastEnd.text());
    expect(pastEndEvents.length).toBe(1);
    expect(pastEndEvents[0]?.kind).toBe('done');
  });

  it('cleans up subscription and stops streaming when client disconnects', async () => {
    let emitLine!: (msg: string) => void;
    let finish!: () => void;

    const job = startJob('k8s:create', 'Create cluster', async (ctx) => {
      ctx.emitStatus('waiting');
      await new Promise<void>((resolve) => {
        emitLine = (msg) => ctx.emitLine(msg);
        finish = resolve;
      });
    });

    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/test/jobs/${job.id}/events`, {
      signal: controller.signal,
    });
    expect(res.status).toBe(200);

    const reader = res.body!.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);

    controller.abort();
    await reader.cancel().catch(() => {});

    // Wait for server-side close handler to fire
    for (let i = 0; i < 20 && closeCallbackCount === 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(closeCallbackCount).toBe(1);

    // Emitting more events after client disconnect must not throw
    emitLine('after disconnect');
    finish();
    await job.promise;
  });
});
