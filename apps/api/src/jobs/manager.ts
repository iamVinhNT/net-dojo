import crypto from 'node:crypto';
import type {
  Job,
  JobContext,
  JobEvent,
  JobEventKind,
  JobRunner,
  JobSubscription,
  JobSummary,
  StartJobOptions,
  StartJobResult,
} from './types.js';

export const RING_BUFFER_CAPACITY = 2000;
export const RING_BUFFER_MAX_BYTES = 1024 * 1024;
export const MAX_JOB_ERROR_BYTES = 4096;
export const MAX_FINISHED_JOBS_PER_KIND = 20;

const NON_ABORTABLE_KINDS = new Set(['cluster:delete', 'k8s:delete', 'env:delete']);

interface InternalJob extends Job {
  nextSeq: number;
  bufferedBytes: number;
  listeners: Set<(event: JobEvent) => void>;
}

const jobs = new Map<string, InternalJob>();

function truncateUtf8(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

export function getJob(id: string): Job | undefined {
  return jobs.get(id);
}

export function getJobSummary(id: string): JobSummary | undefined {
  const job = jobs.get(id);
  if (!job) return undefined;
  return {
    id: job.id,
    kind: job.kind,
    label: job.label,
    state: job.state,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
    error: job.error,
  };
}

export function listJobs(): Job[] {
  return Array.from(jobs.values());
}

export function findRunningJob(predicate: (job: Job) => boolean): Job | undefined {
  for (const job of jobs.values()) {
    if (job.state === 'running' && predicate(job)) {
      return job;
    }
  }
  return undefined;
}

export function findRunningJobForEnv(env: string): Job | undefined {
  return findRunningJob((job) => job.env === env);
}

function pruneFinishedJobs(kind: string): void {
  const finishedForKind: InternalJob[] = [];
  for (const job of jobs.values()) {
    if (job.kind === kind && job.state !== 'running') {
      finishedForKind.push(job);
    }
  }

  if (finishedForKind.length > MAX_FINISHED_JOBS_PER_KIND) {
    finishedForKind.sort((a, b) => {
      const timeA = a.completedAt ?? a.createdAt;
      const timeB = b.completedAt ?? b.createdAt;
      return timeA.localeCompare(timeB);
    });

    const toRemoveCount = finishedForKind.length - MAX_FINISHED_JOBS_PER_KIND;
    for (let i = 0; i < toRemoveCount; i++) {
      const toRemove = finishedForKind[i];
      if (toRemove) {
        jobs.delete(toRemove.id);
      }
    }
  }
}

export function startJob(
  kind: string,
  label: string,
  runner: JobRunner,
  options?: StartJobOptions,
): Job {
  const id = crypto.randomUUID();
  const abortController = new AbortController();
  const createdAt = new Date().toISOString();

  const internalJob: InternalJob = {
    id,
    kind,
    label,
    ...(options?.env !== undefined ? { env: options.env } : {}),
    state: 'running',
    createdAt,
    abortController,
    events: [],
    nextSeq: 0,
    bufferedBytes: 0,
    listeners: new Set(),
    promise: Promise.resolve(),
  };

  let errorEmitted = false;

  function addEvent(eventKind: JobEventKind, rawText: string): JobEvent | undefined {
    if (eventKind === 'error') {
      if (errorEmitted) return undefined;
      errorEmitted = true;
    }

    const text = truncateUtf8(rawText, RING_BUFFER_MAX_BYTES);
    const eventBytes = Buffer.byteLength(text, 'utf8');
    const seq = internalJob.nextSeq++;
    const event: JobEvent = {
      jobId: id,
      seq,
      kind: eventKind,
      text,
    };

    while (
      internalJob.events.length > 0 &&
      (internalJob.events.length >= RING_BUFFER_CAPACITY ||
        internalJob.bufferedBytes + eventBytes > RING_BUFFER_MAX_BYTES)
    ) {
      const evicted = internalJob.events.shift();
      if (evicted) {
        internalJob.bufferedBytes -= Buffer.byteLength(evicted.text, 'utf8');
      }
    }

    internalJob.events.push(event);
    internalJob.bufferedBytes += eventBytes;

    for (const listener of Array.from(internalJob.listeners)) {
      try {
        listener(event);
      } catch {
        // ignore listener errors
      }
    }

    return event;
  }

  const context: JobContext = {
    jobId: id,
    signal: abortController.signal,
    emit: (eventKind, text) => {
      if (eventKind === 'done' || eventKind === 'error') {
        throw new Error(`Job runner cannot emit terminal event kind "${eventKind}"`);
      }
      addEvent(eventKind, text);
    },
    emitLine: (line) => {
      addEvent('line', line);
    },
    emitStatus: (status) => {
      addEvent('status', status);
    },
  };

  internalJob.promise = (async () => {
    try {
      await runner(context);
      internalJob.state = 'succeeded';
      internalJob.completedAt = new Date().toISOString();
      addEvent('done', 'Job completed successfully');
    } catch (err: unknown) {
      internalJob.state = 'failed';
      internalJob.completedAt = new Date().toISOString();
      const rawMessage = err instanceof Error ? err.message : String(err);
      const message = truncateUtf8(rawMessage, MAX_JOB_ERROR_BYTES);
      internalJob.error = message;
      addEvent('error', message);
      addEvent('done', `Job finished with error: ${message}`);
      throw err;
    } finally {
      internalJob.listeners.clear();
      pruneFinishedJobs(kind);
    }
  })();

  // Catch unhandled rejection on internalJob.promise to prevent uncaughtException
  internalJob.promise.catch(() => {});

  jobs.set(id, internalJob);
  return internalJob;
}

/**
 * Starts a job for `env` unless that env already has a running job, in which
 * case the existing job is returned with `alreadyRunning: true` so the route
 * can respond 409 `JOB_RUNNING` with its `jobId`.
 */
export function startEnvJob(
  env: string,
  kind: string,
  label: string,
  runner: JobRunner,
): StartJobResult {
  const existing = findRunningJobForEnv(env);
  if (existing) {
    return { job: existing, alreadyRunning: true };
  }
  const job = startJob(kind, label, runner, { env });
  return { job, alreadyRunning: false };
}

export function subscribe(
  id: string,
  listener: (event: JobEvent) => void,
  after?: number,
): JobSubscription {
  const job = jobs.get(id);
  if (!job) {
    throw new Error(`Unknown job id "${id}"`);
  }

  let replay: JobEvent[];
  if (after === undefined) {
    replay = [...job.events];
  } else {
    const firstEvt = job.events[0];
    if (firstEvt && after < firstEvt.seq - 1) {
      const earliestSeq = firstEvt.seq;
      const gapEvent: JobEvent = {
        jobId: id,
        seq: earliestSeq - 1,
        kind: 'status',
        text: 'Earlier lines were dropped',
      };
      replay = [gapEvent, ...job.events];
    } else {
      replay = job.events.filter((e) => e.seq > after);
    }
  }

  if (job.state === 'running') {
    job.listeners.add(listener);
  }

  return {
    replay,
    unsubscribe: () => {
      job.listeners.delete(listener);
    },
  };
}

/**
 * Shuts down background jobs during server shutdown.
 *
 * Sequence:
 * 1. Abort all running non-delete jobs so their rollback handlers run.
 * 2. Await those jobs to settle.
 * 3. Await running delete jobs to finish without aborting them.
 * 4. Overall grace period default 30s.
 */
export async function shutdownJobs(graceMs = 30_000): Promise<void> {
  const deadline = Date.now() + graceMs;

  const waitWithDeadline = async (promise: Promise<unknown>): Promise<void> => {
    const remaining = Math.max(0, deadline - Date.now());
    if (remaining === 0) return;
    let timeoutId: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<void>((resolve) => {
      timeoutId = setTimeout(resolve, remaining);
    });
    try {
      await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  const abortableJobs = Array.from(jobs.values()).filter(
    (j) => j.state === 'running' && !NON_ABORTABLE_KINDS.has(j.kind),
  );
  if (abortableJobs.length > 0) {
    for (const job of abortableJobs) {
      job.abortController.abort();
    }
    await waitWithDeadline(Promise.allSettled(abortableJobs.map((j) => j.promise)));
  }

  const deleteJobs = Array.from(jobs.values()).filter(
    (j) => j.state === 'running' && NON_ABORTABLE_KINDS.has(j.kind),
  );
  if (deleteJobs.length > 0) {
    await waitWithDeadline(Promise.allSettled(deleteJobs.map((j) => j.promise)));
  }
}

export function resetJobManager(): void {
  jobs.clear();
}
