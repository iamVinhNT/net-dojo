import {
  JobId,
  JobEvent,
  JobEventKind,
  JobSummary,
  JobStateName,
} from '@net-dojo/shared';

export { JobId, JobEvent, JobEventKind, JobSummary, JobStateName };

export type JobState = JobStateName;

export interface JobContext {
  jobId: string;
  signal: AbortSignal;
  emit: (kind: JobEventKind, text: string) => void;
  emitLine: (line: string) => void;
  emitStatus: (status: string) => void;
}

export type JobRunner = (ctx: JobContext) => Promise<void>;

export interface Job {
  id: string;
  kind: string;
  label: string;
  env?: string;
  state: JobStateName;
  createdAt: string;
  completedAt?: string;
  error?: string;
  abortController: AbortController;
  events: JobEvent[];
  promise: Promise<void>;
}

export interface StartJobOptions {
  env?: string;
}

export interface StartJobResult {
  job: Job;
  alreadyRunning: boolean;
}

export interface JobSubscription {
  replay: JobEvent[];
  unsubscribe: () => void;
}
