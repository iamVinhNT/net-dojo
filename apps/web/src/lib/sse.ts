import { JobEvent } from '@net-dojo/shared';

export interface JobStreamError {
  code: 'JOB_ERROR' | 'STREAM_ERROR';
  message: string;
}

export interface JobStreamOptions {
  jobId: string;
  onEvent?: (event: JobEvent) => void;
  onStatus?: (status: string, event: JobEvent) => void;
  onDone?: (event: JobEvent) => void;
  onError?: (error: JobStreamError) => void;
}

export interface JobStreamHandle {
  close: () => void;
}

export function openJobStream(options: JobStreamOptions): JobStreamHandle {
  const { jobId, onEvent, onStatus, onDone, onError } = options;

  const url = `/api/jobs/${encodeURIComponent(jobId)}/events`;
  const eventSource = new EventSource(url);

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
      onEvent?.(jobEv);

      if (jobEv.kind === 'status') {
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
      message: 'Connection to the job stream was lost.',
    });
  };

  return {
    close: closeConnection,
  };
}
