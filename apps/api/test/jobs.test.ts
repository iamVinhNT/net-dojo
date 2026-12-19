import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  startJob,
  startEnvJob,
  findRunningJobForEnv,
  getJob,
  getJobSummary,
  subscribe,
  shutdownJobs,
  resetJobManager,
  MAX_JOB_ERROR_BYTES,
  RING_BUFFER_CAPACITY,
  RING_BUFFER_MAX_BYTES,
  JobId,
  JobSummary,
  type JobEvent,
} from '../src/jobs/index.js';

describe('Job Manager', () => {
  beforeEach(() => {
    resetJobManager();
  });

  afterEach(async () => {
    await shutdownJobs(100);
    resetJobManager();
  });

  describe('JobId validation', () => {
    it('validates UUID format', () => {
      const valid = '12345678-1234-4234-8234-123456789abc';
      expect(JobId.parse(valid)).toBe(valid);
    });

    it('rejects invalid job IDs', () => {
      expect(() => JobId.parse('')).toThrow();
      expect(() => JobId.parse('not-a-uuid')).toThrow();
      expect(() => JobId.parse('../traversal')).toThrow();
      expect(() => JobId.parse('12345678-1234-1234-1234-123456789abZ')).toThrow();
    });
  });

  describe('startJob and lifecycle', () => {
    it('starts a job in running state with valid id and timestamps', async () => {
      let resolveRun!: () => void;
      const runPromise = new Promise<void>((res) => {
        resolveRun = res;
      });

      const job = startJob('test-kind', 'test-label', async (ctx) => {
        ctx.emitStatus('initializing');
        ctx.emitLine('Starting task');
        await runPromise;
        ctx.emitLine('Finished task');
      });

      expect(job.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(job.kind).toBe('test-kind');
      expect(job.label).toBe('test-label');
      expect(job.state).toBe('running');
      expect(job.createdAt).toBeDefined();
      expect(job.completedAt).toBeUndefined();

      expect(getJob(job.id)).toBe(job);

      resolveRun();
      await job.promise;

      expect(job.state).toBe('succeeded');
      expect(job.completedAt).toBeDefined();
      expect(job.error).toBeUndefined();

      const summary = getJobSummary(job.id);
      expect(summary).toEqual({
        id: job.id,
        kind: 'test-kind',
        label: 'test-label',
        state: 'succeeded',
        createdAt: job.createdAt,
        completedAt: job.completedAt,
        error: undefined,
      });
      expect(() => JobSummary.parse(summary)).not.toThrow();
    });

    it('marks job as failed when runner throws an error and keeps error message', async () => {
      const job = startJob('fail-kind', 'fail-label', async () => {
        throw new Error('Explosive failure');
      });

      await expect(job.promise).rejects.toThrow('Explosive failure');

      expect(job.state).toBe('failed');
      expect(job.error).toBe('Explosive failure');
      expect(job.completedAt).toBeDefined();

      const summary = getJobSummary(job.id);
      expect(summary?.error).toBe('Explosive failure');

      const events = job.events;
      const errorEvent = events.find((e) => e.kind === 'error');
      expect(errorEvent).toBeDefined();
      expect(errorEvent?.text).toBe('Explosive failure');

      const lastEvent = events[events.length - 1];
      expect(lastEvent?.kind).toBe('done');
      expect(lastEvent?.text).toContain('Explosive failure');
    });
  });

  describe('startEnvJob (one running job per env)', () => {
    it('returns existing running job with alreadyRunning=true for same env', async () => {
      let resolveFirst!: () => void;
      const firstPromise = new Promise<void>((res) => {
        resolveFirst = res;
      });

      const first = startEnvJob('k8s', 'k8s:create', 'Create k8s cluster', async () => {
        await firstPromise;
      });
      expect(first.alreadyRunning).toBe(false);
      expect(first.job.env).toBe('k8s');
      expect(findRunningJobForEnv('k8s')).toBe(first.job);

      let secondRunnerCalled = false;
      const second = startEnvJob('k8s', 'k8s:create', 'Create k8s cluster', async () => {
        secondRunnerCalled = true;
      });
      expect(second.alreadyRunning).toBe(true);
      expect(second.job.id).toBe(first.job.id);
      expect(secondRunnerCalled).toBe(false);

      // Different env can still start its own job
      let resolveDind!: () => void;
      const dindPromise = new Promise<void>((res) => {
        resolveDind = res;
      });
      const dind = startEnvJob('dind', 'dind:create', 'Create dind', async () => {
        await dindPromise;
      });
      expect(dind.alreadyRunning).toBe(false);
      expect(dind.job.id).not.toBe(first.job.id);

      resolveFirst();
      resolveDind();
      await Promise.all([first.job.promise, dind.job.promise]);

      // Once finished, a new job for the same env starts normally
      expect(findRunningJobForEnv('k8s')).toBeUndefined();
      const third = startEnvJob('k8s', 'k8s:create', 'Create k8s cluster again', async () => {});
      expect(third.alreadyRunning).toBe(false);
      expect(third.job.id).not.toBe(first.job.id);
      await third.job.promise;
    });
  });

  describe('Ring buffer (lines and bytes)', () => {
    it('caps stored events at 2000 and retains monotonically increasing seq numbers', async () => {
      const totalEvents = 2500;
      const job = startJob('buffer-test', 'test', async (ctx) => {
        for (let i = 0; i < totalEvents; i++) {
          ctx.emitLine(`line-${i}`);
        }
      });

      await job.promise;

      expect(job.events.length).toBe(RING_BUFFER_CAPACITY);
      const last = job.events[job.events.length - 1];
      expect(last?.kind).toBe('done');
      expect(last?.seq).toBe(2500);

      const firstRetained = job.events[0];
      expect(firstRetained?.seq).toBe(501);
      expect(firstRetained?.text).toBe('line-501');
    });

    it('caps stored event bytes at RING_BUFFER_MAX_BYTES by evicting older events', async () => {
      const chunk = 'x'.repeat(64 * 1024); // 64 KiB per line
      const job = startJob('byte-buffer-test', 'test', async (ctx) => {
        for (let i = 0; i < 30; i++) {
          ctx.emitLine(`${i}:${chunk}`);
        }
      });

      await job.promise;

      const totalBytes = job.events.reduce(
        (sum, e) => sum + Buffer.byteLength(e.text, 'utf8'),
        0,
      );
      expect(totalBytes).toBeLessThanOrEqual(RING_BUFFER_MAX_BYTES);
      expect(job.events.length).toBeLessThan(31);
      expect(job.events[0]?.seq).toBeGreaterThan(0);
      expect(job.events[job.events.length - 1]?.kind).toBe('done');
    });

    it('truncates an oversized job.error by UTF-8 bytes without splitting multi-byte characters', async () => {
      // 'é' is 2 bytes in UTF-8; repeating it exceeds MAX_JOB_ERROR_BYTES with an odd boundary test.
      const hugeMessage = 'a' + 'é'.repeat(MAX_JOB_ERROR_BYTES);
      const job = startJob('huge-error-test', 'test', async () => {
        throw new Error(hugeMessage);
      });

      await expect(job.promise).rejects.toThrow();

      expect(job.error).toBeDefined();
      expect(Buffer.byteLength(job.error!, 'utf8')).toBeLessThanOrEqual(MAX_JOB_ERROR_BYTES);
      expect(job.error).not.toContain('\uFFFD');
      const totalBytes = job.events.reduce(
        (sum, e) => sum + Buffer.byteLength(e.text, 'utf8'),
        0,
      );
      expect(totalBytes).toBeLessThanOrEqual(RING_BUFFER_MAX_BYTES);
    });
  });

  describe('Subscribers (replay and follow)', () => {
    it('replays all buffered events when after is undefined', async () => {
      const job = startJob('replay-test', 'test', async (ctx) => {
        ctx.emitLine('msg-0');
        ctx.emitLine('msg-1');
        ctx.emitLine('msg-2');
      });

      await job.promise;

      const received: JobEvent[] = [];
      const sub = subscribe(job.id, (e) => received.push(e));
      expect(sub.replay.length).toBe(4);
      expect(sub.replay.map((e) => e.text)).toEqual([
        'msg-0',
        'msg-1',
        'msg-2',
        'Job completed successfully',
      ]);
      sub.unsubscribe();
    });

    it('replays only events strictly greater than sequence number "after"', async () => {
      const job = startJob('replay-after-test', 'test', async (ctx) => {
        ctx.emitLine('msg-0');
        ctx.emitLine('msg-1');
        ctx.emitLine('msg-2');
      });

      await job.promise;

      const sub = subscribe(job.id, () => {}, 1);
      expect(sub.replay.map((e) => e.seq)).toEqual([2, 3]);
      expect(sub.replay.map((e) => e.text)).toEqual(['msg-2', 'Job completed successfully']);
      sub.unsubscribe();
    });

    it('follows live events as they are emitted', async () => {
      let emitNext!: (line: string) => void;
      let finishRun!: () => void;

      const job = startJob('live-test', 'test', async (ctx) => {
        ctx.emitLine('early-msg');
        await new Promise<void>((resolve) => {
          emitNext = (msg) => ctx.emitLine(msg);
          finishRun = resolve;
        });
      });

      const liveEvents: JobEvent[] = [];
      const sub = subscribe(job.id, (event) => {
        liveEvents.push(event);
      });

      expect(sub.replay.length).toBe(1);
      expect(sub.replay[0]?.text).toBe('early-msg');

      emitNext('mid-msg-1');
      emitNext('mid-msg-2');
      finishRun();
      await job.promise;

      expect(liveEvents.map((e) => e.text)).toEqual([
        'mid-msg-1',
        'mid-msg-2',
        'Job completed successfully',
      ]);
      sub.unsubscribe();
    });

    it('throws when subscribing to non-existent job id', () => {
      expect(() => subscribe('00000000-0000-0000-0000-000000000000', () => {})).toThrow(
        'Unknown job id',
      );
    });
  });

  describe('shutdownJobs', () => {
    it('aborts all running non-delete jobs via AbortController signal', async () => {
      let aborted1 = false;
      let aborted2 = false;

      const job1 = startJob('abort-1', 'label-1', async (ctx) => {
        ctx.signal.addEventListener('abort', () => {
          aborted1 = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 10000));
      });

      const job2 = startJob('abort-2', 'label-2', async (ctx) => {
        ctx.signal.addEventListener('abort', () => {
          aborted2 = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 10000));
      });

      expect(job1.state).toBe('running');
      expect(job2.state).toBe('running');

      await shutdownJobs(500);

      expect(aborted1).toBe(true);
      expect(aborted2).toBe(true);
      expect(job1.abortController.signal.aborted).toBe(true);
      expect(job2.abortController.signal.aborted).toBe(true);
    });

    it('does not abort running delete jobs during shutdownJobs', async () => {
      let deleteAborted = false;
      const delJob = startJob('k8s:delete', 'k8s', async (ctx) => {
        ctx.signal.addEventListener('abort', () => {
          deleteAborted = true;
        });
        await new Promise((r) => setTimeout(r, 50));
      });

      await shutdownJobs(200);
      expect(deleteAborted).toBe(false);
      expect(delJob.state).toBe('succeeded');
    });
  });

  describe('Pruning and Gap Events', () => {
    it('prunes finished jobs to keep at most 20 most recent per kind', async () => {
      const jobIds: string[] = [];
      for (let i = 0; i < 25; i++) {
        const j = startJob('k8s:create', `1.${i}`, async () => {});
        jobIds.push(j.id);
        await j.promise;
      }

      for (let i = 0; i < 5; i++) {
        expect(getJob(jobIds[i]!)).toBeUndefined();
      }
      for (let i = 5; i < 25; i++) {
        expect(getJob(jobIds[i]!)).toBeDefined();
      }
    });

    it('sends a gap event first when replay request after is below the evicted range', async () => {
      const totalEvents = 2100;
      const job = startJob('buffer-gap-test', 'test', async (ctx) => {
        for (let i = 0; i < totalEvents; i++) {
          ctx.emitLine(`line ${i}`);
        }
      });
      await job.promise;

      expect(job.events[0]?.seq).toBeGreaterThan(50);

      const sub = subscribe(job.id, () => {}, 10);
      expect(sub.replay.length).toBeGreaterThan(0);

      const firstEvent = sub.replay[0]!;
      expect(firstEvent.kind).toBe('status');
      expect(firstEvent.text).toBe('Earlier lines were dropped');
      expect(firstEvent.seq).toBe(job.events[0]!.seq - 1);
      expect(sub.replay[1]!.seq).toBe(job.events[0]!.seq);
    });

    it('rejects ctx.emit for terminal kinds done and error', async () => {
      const doneJob = startJob('reject-done-test', 'test', async (ctx) => {
        expect(() => ctx.emit('done', 'nope')).toThrow(/terminal event kind "done"/);
        expect(() => ctx.emit('error', 'nope')).toThrow(/terminal event kind "error"/);
      });
      await doneJob.promise;
      expect(doneJob.state).toBe('succeeded');
      expect(doneJob.events.filter((e) => e.kind === 'error')).toHaveLength(0);
      expect(doneJob.events.filter((e) => e.kind === 'done')).toHaveLength(1);
    });
  });
});
