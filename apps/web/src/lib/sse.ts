import type { QueryClient } from '@tanstack/react-query';
import { JobEvent } from '@net-dojo/shared';
import { queryKeys } from './query-keys.js';

export interface JobStreamError {
  code: string;
  message: string;
}

export interface JobStreamOptions {
  jobId: string;
  after?: number;
  queryClient: QueryClient;
  onEvent?: (event: JobEvent) => void;
  onLine?: (line: string, event: JobEvent) => void;
  onStatus?: (status: string, event: JobEvent) => void;
  onDone?: (event: JobEvent) => void;
  onError?: (error: JobStreamError) => void;
}

export interface JobStreamHandle {
  close: () => void;
}

const MAX_JOB_EVENTS = 2000;

export function openJobStream(options: JobStreamOptions): JobStreamHandle {
  const { jobId, after, queryClient, onEvent, onLine, onStatus, onDone, onError } = options;

  const url =
    after !== undefined
      ? `/api/jobs/${encodeURIComponent(jobId)}/events?after=${encodeURIComponent(after)}`
      : `/api/jobs/${encodeURIComponent(jobId)}/events`;

  const eventSource = new EventSource(url);
  const cacheKey = queryKeys.jobs.events(jobId);

  let isClosed = false;

  const closeConnection = () => {
    if (!isClosed) {
      isClosed = true;
      eventSource.close();
    }
  };

  eventSource.onmessage = (event: MessageEvent) => {
    if (isClosed) return;
    try {
      const data: unknown = JSON.parse(String(event.data));
      const parsed = JobEvent.safeParse(data);
      if (!parsed.success) return;

      const jobEv = parsed.data;

      queryClient.setQueryData<JobEvent[]>(cacheKey, (old = []) => {
        if (old.some((e) => e.seq === jobEv.seq)) {
          return old;
        }
        const next = [...old, jobEv];
        return next.length > MAX_JOB_EVENTS ? next.slice(next.length - MAX_JOB_EVENTS) : next;
      });

      onEvent?.(jobEv);

      if (jobEv.kind === 'line') {
        onLine?.(jobEv.text, jobEv);
      } else if (jobEv.kind === 'status') {
        onStatus?.(jobEv.text, jobEv);
      } else if (jobEv.kind === 'done') {
        closeConnection();
        onDone?.(jobEv);
      } else if (jobEv.kind === 'error') {
        closeConnection();
        onError?.({
          code: 'JOB_ERROR',
          message: jobEv.text || 'Job failed',
        });
      }
    } catch {
      // Ignore parse failure
    }
  };

  eventSource.onerror = () => {
    if (isClosed) return;
    closeConnection();
    onError?.({
      code: 'STREAM_ERROR',
      message: 'Job stream disconnected. Retry to resume.',
    });
  };

  return {
    close: closeConnection,
  };
}
