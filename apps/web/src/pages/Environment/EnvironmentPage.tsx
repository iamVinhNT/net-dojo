import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink } from 'react-router-dom';
import { AlertCircle, Box, Layers, Loader2, Play, RotateCw, Server, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { EnvName, EnvState, JobEvent } from '@net-dojo/shared';
import { ExamGatedControl } from '@/components/lab/ExamGatedControl.js';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState, renderInlineCode } from '@/components/layout/PageState.js';
import { ConfirmDialog } from '@/components/layout/ConfirmDialog.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { tone } from '@/components/lab/tokens.js';
import { ApiRequestError, createK8sEnv, deleteEnv, getEnv, getJob, getPreflight } from '@/lib/api.js';
import { describeApiError } from '@/lib/errors.js';
import { queryKeys } from '@/lib/query-keys.js';
import { openJobStream } from '@/lib/sse.js';
import { cn } from '@/lib/utils.js';
import { useExamSession } from '@/pages/Exam/use-exam-session.js';
import { EnvironmentChecksPanel } from './EnvironmentChecksPanel.js';
import { JobProgressPanel } from './JobProgressPanel.js';

function formatStartedAt(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

const ENV_BADGE_MAP: Record<EnvState['state'], { label: string; className: string }> = {
  running: { label: 'Running', className: tone('badgeCompleted') },
  creating: { label: 'Creating', className: tone('badgeInProgress') },
  stopped: { label: 'Stopped', className: tone('badgeNotStarted') },
  absent: { label: 'Not created', className: tone('badgeNotStarted') },
  error: { label: 'Error', className: tone('resultBadgeFailed') },
};

const EnvStatusBadge: React.FC<{ state: EnvState['state']; labelOverride?: string; testId?: string }> = ({
  state,
  labelOverride,
  testId,
}) => {
  const cfg = labelOverride
    ? { label: labelOverride, className: tone('badgeWarning') }
    : ENV_BADGE_MAP[state];
  return (
    <Badge
      variant="secondary"
      data-testid={testId}
      className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', cfg.className)}
    >
      {cfg.label}
    </Badge>
  );
};

const ENV_CREATING_REASON = 'Disabled while the environment is being created.';

const CreateClusterErrorAlert: React.FC<{
  error: unknown;
  onRetry?: () => void;
  isRetrying?: boolean;
  retryDisabled?: boolean;
}> = ({ error, onRetry, isRetrying = false, retryDisabled = false }) => {
  const ref = useRef<HTMLDivElement>(null);
  const info = describeApiError(error);

  useEffect(() => {
    ref.current?.scrollIntoView?.({ behavior: 'auto', block: 'center' });
  }, [error]);

  return (
    <div
      ref={ref}
      role="alert"
      data-testid="create-cluster-error"
      className={cn(
        'scroll-mt-4 scroll-mb-4 flex flex-wrap items-start justify-between gap-2 rounded-md border border-danger/30 p-3 text-left text-xs',
        tone('dangerCardPanel')
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertCircle className={cn('mt-0.5 size-4 shrink-0', tone('dangerCardPanelIcon'))} aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="font-medium">{renderInlineCode(info.cause)}</p>
          <p className="text-muted-foreground">{renderInlineCode(info.nextStep)}</p>
        </div>
      </div>
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={retryDisabled || isRetrying}
          data-testid="create-cluster-error-retry"
          onClick={onRetry}
          className="shrink-0 gap-1.5"
        >
          <RotateCw className="size-3.5" aria-hidden="true" />
          {isRetrying ? 'Starting...' : 'Retry'}
        </Button>
      )}
    </div>
  );
};

interface ActiveJobState {
  jobId: string;
  startedAt: number;
  streamEpoch: number;
  status: string;
  events: JobEvent[];
  isComplete: boolean;
  isError: boolean;
  isDisconnected: boolean;
  errorMessage?: string;
}

export const EnvironmentPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [confirmEnv, setConfirmEnv] = useState<EnvName | null>(null);
  const [activeJob, setActiveJob] = useState<ActiveJobState | null>(null);
  const dismissedJobIdsRef = useRef<Set<string>>(new Set());
  const createClusterBtnRef = useRef<HTMLButtonElement>(null);
  const deleteClusterBtnRef = useRef<HTMLButtonElement>(null);
  const k8sCardHeadingRef = useRef<HTMLDivElement>(null);

  const preflightQuery = useQuery({
    queryKey: queryKeys.preflight.status(),
    queryFn: getPreflight,
    staleTime: 60_000,
  });

  const envQuery = useQuery({
    queryKey: queryKeys.env.status(),
    queryFn: getEnv,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const examQuery = useExamSession(false);
  const examRunning =
    examQuery.data?.starting?.state === 'running' || examQuery.data?.session?.status === 'active';

  const startJobTracking = useCallback(
    (jobId: string, clearDismissed = false) => {
      if (clearDismissed) {
        dismissedJobIdsRef.current.delete(jobId);
      }
      setActiveJob({
        jobId,
        startedAt: Date.now(),
        streamEpoch: 0,
        status: 'Starting cluster creation...',
        events: [],
        isComplete: false,
        isError: false,
        isDisconnected: false,
      });
      void getJob(jobId)
        .then((job) => {
          const parsedStart = Date.parse(job.createdAt);
          if (job.state === 'succeeded' || job.state === 'failed') {
            void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
          }
          setActiveJob((prev) => {
            if (!prev || prev.jobId !== jobId) return prev;
            const startedAt = Number.isNaN(parsedStart) ? prev.startedAt : parsedStart;
            if (job.state === 'succeeded') {
              return { ...prev, startedAt, isComplete: true, isDisconnected: false, status: 'Cluster ready.' };
            }
            if (job.state === 'failed') {
              return {
                ...prev,
                startedAt,
                isError: true,
                isDisconnected: false,
                errorMessage: job.error,
                status: 'Failed',
              };
            }
            return { ...prev, startedAt };
          });
        })
        .catch(() => undefined);
    },
    [queryClient]
  );

  const createK8sMutation = useMutation({
    mutationFn: createK8sEnv,
    onSuccess: async (res) => {
      startJobTracking(res.jobId, true);
      await queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.code === 'JOB_RUNNING' && err.jobId) {
        startJobTracking(err.jobId, true);
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (env: EnvName) => deleteEnv(env),
    onSuccess: async (_res, env) => {
      setConfirmEnv(null);
      if (env === 'k8s') setActiveJob(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
      const labels: Record<EnvName, string> = {
        sandbox: 'Sandbox deleted.',
        dind: 'Docker-in-Docker deleted.',
        k8s: 'Kubernetes cluster deleted.',
      };
      toast.success(labels[env]);
    },
  });

  const k8s = envQuery.data?.k8s;

  // Auto-attach to a running k8s creation job on reload (skip jobs the user dismissed)
  useEffect(() => {
    if (
      k8s?.state === 'creating' &&
      k8s.jobId &&
      activeJob?.jobId !== k8s.jobId &&
      !dismissedJobIdsRef.current.has(k8s.jobId)
    ) {
      startJobTracking(k8s.jobId);
    }
  }, [k8s?.state, k8s?.jobId, activeJob?.jobId, startJobTracking]);

  const handleDismissJob = useCallback(() => {
    if (activeJob) {
      dismissedJobIdsRef.current.add(activeJob.jobId);
    }
    setActiveJob(null);
    requestAnimationFrame(() => {
      if (createClusterBtnRef.current && !createClusterBtnRef.current.disabled) {
        createClusterBtnRef.current.focus();
      } else if (deleteClusterBtnRef.current && !deleteClusterBtnRef.current.disabled) {
        deleteClusterBtnRef.current.focus();
      } else {
        k8sCardHeadingRef.current?.focus();
      }
    });
  }, [activeJob]);

  // Stream SSE job events while activeJob is running and connected
  const activeJobId =
    activeJob && !activeJob.isComplete && !activeJob.isError && !activeJob.isDisconnected
      ? activeJob.jobId
      : null;
  const activeStreamEpoch = activeJob?.streamEpoch ?? 0;

  useEffect(() => {
    if (!activeJobId) return;

    const handle = openJobStream({
      jobId: activeJobId,
      onEvent: (ev) => {
        setActiveJob((prev) => {
          if (!prev || prev.jobId !== activeJobId) return prev;
          if (prev.events.some((e) => e.seq === ev.seq)) return prev;
          return { ...prev, events: [...prev.events, ev] };
        });
      },
      onStatus: (status) => {
        setActiveJob((prev) => (prev && prev.jobId === activeJobId ? { ...prev, status } : prev));
      },
      onDone: () => {
        setActiveJob((prev) =>
          prev && prev.jobId === activeJobId
            ? { ...prev, isComplete: true, isDisconnected: false, status: 'Cluster ready.' }
            : prev
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
      },
      onError: (err) => {
        if (err.code === 'STREAM_ERROR') {
          setActiveJob((prev) =>
            prev && prev.jobId === activeJobId
              ? { ...prev, isDisconnected: true, status: 'Stream disconnected' }
              : prev
          );
          return;
        }
        setActiveJob((prev) =>
          prev && prev.jobId === activeJobId
            ? { ...prev, isError: true, isDisconnected: false, errorMessage: err.message, status: 'Failed' }
            : prev
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
      },
    });

    return () => handle.close();
  }, [activeJobId, activeStreamEpoch, queryClient]);

  const sandbox = envQuery.data?.sandbox;
  const dind = envQuery.data?.dind;

  const isAttachedJobRunningError =
    createK8sMutation.error instanceof ApiRequestError &&
    createK8sMutation.error.code === 'JOB_RUNNING' &&
    Boolean(createK8sMutation.error.jobId);
  const showCreateError = createK8sMutation.isError && !isAttachedJobRunningError;

  const openDeleteDialog = (env: EnvName) => {
    deleteMutation.reset();
    setConfirmEnv(env);
  };

  const handleCreateCluster = () => {
    createK8sMutation.reset();
    createK8sMutation.mutate();
  };

  const handleReconnectJob = () => {
    if (!activeJob) return;
    const jobId = activeJob.jobId;
    void getJob(jobId)
      .then((job) => {
        const parsedStart = Date.parse(job.createdAt);
        if (job.state === 'succeeded') {
          setActiveJob((prev) =>
            prev && prev.jobId === jobId
              ? {
                  ...prev,
                  startedAt: Number.isNaN(parsedStart) ? prev.startedAt : parsedStart,
                  isComplete: true,
                  isDisconnected: false,
                  status: 'Cluster ready.',
                }
              : prev
          );
          void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
          return;
        }
        if (job.state === 'failed') {
          setActiveJob((prev) =>
            prev && prev.jobId === jobId
              ? {
                  ...prev,
                  startedAt: Number.isNaN(parsedStart) ? prev.startedAt : parsedStart,
                  isError: true,
                  isDisconnected: false,
                  errorMessage: job.error,
                  status: 'Failed',
                }
              : prev
          );
          void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
          return;
        }
        setActiveJob((prev) =>
          prev && prev.jobId === jobId
            ? {
                ...prev,
                startedAt: Number.isNaN(parsedStart) ? prev.startedAt : parsedStart,
                isDisconnected: false,
                streamEpoch: prev.streamEpoch + 1,
                status: 'Reconnecting to job stream...',
              }
            : prev
        );
      })
      .catch((err) => {
        if (err instanceof ApiRequestError && err.status === 404) {
          setActiveJob(null);
          void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
          toast.info('The previous job is no longer available. Environment status refreshed.');
          return;
        }
        setActiveJob((prev) =>
          prev && prev.jobId === jobId
            ? {
                ...prev,
                isDisconnected: false,
                streamEpoch: prev.streamEpoch + 1,
                status: 'Reconnecting to job stream...',
              }
            : prev
        );
      });
  };

  const k8sDisconnected = Boolean(activeJob && activeJob.isDisconnected && !activeJob.isComplete && !activeJob.isError);
  const jobPanelLabel = activeJob?.isError
    ? 'Kubernetes cluster creation failed'
    : activeJob?.isComplete
      ? 'Kubernetes cluster created'
      : activeJob?.isDisconnected
        ? 'Kubernetes cluster creation (disconnected)'
        : 'Creating Kubernetes cluster';

  return (
    <div data-testid="environment-page" className="space-y-6 p-4 sm:py-6">
      <PageHeader
        title="Environment"
        description="Host readiness checks and the sandbox, Docker-in-Docker, and Kubernetes environments."
      />

      <EnvironmentChecksPanel
        data={preflightQuery.data}
        isLoading={preflightQuery.isLoading}
        isFetching={preflightQuery.isFetching}
        error={preflightQuery.error}
        onRetry={() => void preflightQuery.refetch()}
      />

      {/* 1. Network sandbox */}
      <section aria-labelledby="sandbox-section-heading" className="space-y-3" data-testid="sandbox-section">
        <h2 id="sandbox-section-heading" className="text-base font-semibold text-foreground">
          Network sandbox
        </h2>

        {envQuery.isLoading && (
          <PageState variant="loading" label="Loading sandbox status">
            <Skeleton className="h-44 w-full rounded-lg motion-reduce:animate-none" />
          </PageState>
        )}

        {!envQuery.isLoading && envQuery.isError && (
          <PageState
            variant="error"
            headingLevel="h3"
            title="Could not load sandbox status"
            error={envQuery.error}
            onRetry={() => void envQuery.refetch()}
          />
        )}

        {!envQuery.isLoading && !envQuery.isError && sandbox?.state === 'absent' && (
          <PageState
            variant="empty"
            headingLevel="h3"
            icon={<Server className="size-5" aria-hidden="true" />}
            title="Sandbox not created"
            message="The sandbox is not created yet. Start a lab to create the network sandbox."
            action={
              <Button asChild size="sm">
                <NavLink to="/labs">Go to Labs</NavLink>
              </Button>
            }
          />
        )}

        {!envQuery.isLoading && !envQuery.isError && sandbox && sandbox.state !== 'absent' && (
          <Card data-testid="sandbox-card" className="rounded-lg shadow-none">
            <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
              <div className="flex items-center gap-2.5">
                <Server className="size-4 text-muted-foreground" aria-hidden="true" />
                <CardTitle className="font-mono text-sm font-semibold">net-dojo-sandbox</CardTitle>
              </div>
              <EnvStatusBadge state={sandbox.state} testId="sandbox-status-badge" />
            </CardHeader>

            <CardContent className="space-y-4 text-sm">
              {sandbox.state === 'error' && (
                <div
                  role="alert"
                  data-testid="sandbox-error-banner"
                  className={cn('flex items-start gap-2 rounded-md border border-danger/30 p-3 text-xs', tone('dangerCardPanel'))}
                >
                  <AlertCircle className={cn('mt-0.5 size-4 shrink-0', tone('dangerCardPanelIcon'))} aria-hidden="true" />
                  <div className="space-y-0.5">
                    <p className="font-medium">{sandbox.error ?? 'The network sandbox entered an error state.'}</p>
                    <p className="text-muted-foreground">
                      Check Docker and Environment checks, delete the sandbox, then start a lab again.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Container</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-sandbox</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Network</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-net</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Image</p>
                  <p className="font-mono text-xs text-foreground [overflow-wrap:anywhere]">
                    {sandbox.imageTag ?? '—'}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Started</p>
                  <p className="font-mono text-xs text-foreground">{formatStartedAt(sandbox.startedAt)}</p>
                </div>
              </div>
            </CardContent>

            <CardFooter className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <ExamGatedControl
                gated={examRunning || sandbox.state === 'creating'}
                reason={examRunning ? undefined : ENV_CREATING_REASON}
              >
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={examRunning || sandbox.state === 'creating'}
                  data-testid="delete-sandbox-button"
                  onClick={() => openDeleteDialog('sandbox')}
                  className="gap-1.5"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  Delete sandbox
                </Button>
              </ExamGatedControl>
            </CardFooter>
          </Card>
        )}
      </section>

      {/* 2. Docker-in-Docker (Module 11) */}
      <section aria-labelledby="dind-section-heading" className="space-y-3" data-testid="dind-section">
        <h2 id="dind-section-heading" className="text-base font-semibold text-foreground">
          Docker-in-Docker (Module 11)
        </h2>

        {envQuery.isLoading && (
          <PageState variant="loading" label="Loading Docker-in-Docker status">
            <Skeleton className="h-44 w-full rounded-lg motion-reduce:animate-none" />
          </PageState>
        )}

        {!envQuery.isLoading && envQuery.isError && (
          <p className="text-xs text-muted-foreground" data-testid="dind-status-unavailable">
            Status unavailable while environment status cannot be loaded. Use Retry in Network sandbox above to reload.
          </p>
        )}

        {!envQuery.isLoading && !envQuery.isError && dind?.state === 'absent' && (
          <PageState
            variant="empty"
            headingLevel="h3"
            icon={<Box className="size-5" aria-hidden="true" />}
            title="Docker-in-Docker not created"
            message="The dind environment is not created yet. Start a Module 11 lab to create it (~0.4 GB RAM)."
            action={
              <Button asChild size="sm">
                <NavLink to="/labs#module-11">Go to Module 11 labs</NavLink>
              </Button>
            }
          />
        )}

        {!envQuery.isLoading && !envQuery.isError && dind && dind.state !== 'absent' && (
          <Card data-testid="dind-card" className="rounded-lg shadow-none">
            <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
              <div className="flex items-center gap-2.5">
                <Box className="size-4 text-muted-foreground" aria-hidden="true" />
                <CardTitle className="font-mono text-sm font-semibold">net-dojo-dind</CardTitle>
              </div>
              <EnvStatusBadge state={dind.state} testId="dind-status-badge" />
            </CardHeader>

            <CardContent className="space-y-4 text-sm">
              {dind.state === 'creating' && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="dind-creating-progress"
                  className={cn(
                    'flex items-center gap-2.5 rounded-md border border-border bg-muted/50 px-3 py-2.5 text-xs text-foreground'
                  )}
                >
                  <Loader2 className="size-4 shrink-0 animate-spin text-link motion-reduce:animate-none" aria-hidden="true" />
                  <span>Creating Docker-in-Docker environment...</span>
                </div>
              )}
              {dind.state === 'error' && (
                <div
                  role="alert"
                  data-testid="dind-error-banner"
                  className={cn('flex items-start gap-2 rounded-md border border-danger/30 p-3 text-xs', tone('dangerCardPanel'))}
                >
                  <AlertCircle className={cn('mt-0.5 size-4 shrink-0', tone('dangerCardPanelIcon'))} aria-hidden="true" />
                  <div className="space-y-0.5">
                    <p className="font-medium">{dind.error ?? 'Docker-in-Docker failed to start.'}</p>
                    <p className="text-muted-foreground">
                      Check Docker and Environment checks, delete dind, then start a Module 11 lab again.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Container</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-dind</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Network</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-dind-net</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Volume</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-dind-cache</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Image</p>
                  <p className="font-mono text-xs text-foreground [overflow-wrap:anywhere]">
                    {dind.imageTag ?? '—'}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Started</p>
                  <p className="font-mono text-xs text-foreground">{formatStartedAt(dind.startedAt)}</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Memory</p>
                  <p className="font-mono text-xs text-foreground">~0.4 GB RAM</p>
                </div>
              </div>
            </CardContent>

            <CardFooter className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <ExamGatedControl
                gated={examRunning || dind.state === 'creating'}
                reason={examRunning ? undefined : ENV_CREATING_REASON}
              >
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={examRunning || dind.state === 'creating'}
                  data-testid="delete-dind-button"
                  onClick={() => openDeleteDialog('dind')}
                  className="gap-1.5"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  Delete dind
                </Button>
              </ExamGatedControl>
            </CardFooter>
          </Card>
        )}
      </section>

      {/* 3. Kubernetes cluster (Module 12) */}
      <section aria-labelledby="k8s-section-heading" className="space-y-3" data-testid="k8s-section">
        <h2 id="k8s-section-heading" className="text-base font-semibold text-foreground">
          Kubernetes cluster (Module 12)
        </h2>

        {envQuery.isLoading && (
          <PageState variant="loading" label="Loading Kubernetes cluster status">
            <Skeleton className="h-44 w-full rounded-lg motion-reduce:animate-none" />
          </PageState>
        )}

        {!envQuery.isLoading && envQuery.isError && (
          <p className="text-xs text-muted-foreground" data-testid="k8s-status-unavailable">
            Status unavailable while environment status cannot be loaded. Use Retry in Network sandbox above to reload.
          </p>
        )}

        {!envQuery.isLoading && !envQuery.isError && k8s?.state === 'absent' && !activeJob && (
          <PageState
            variant="empty"
            headingLevel="h3"
            icon={<Layers className="size-5" aria-hidden="true" />}
            title="Kubernetes cluster not created"
            message="Create the kind cluster (1 control-plane, 2 workers) and workstation before starting Module 12 labs (~1.5 GB RAM)."
            action={
              <div className="flex flex-col items-center gap-3">
                <ExamGatedControl gated={examRunning}>
                  <Button
                    ref={createClusterBtnRef}
                    type="button"
                    size="sm"
                    disabled={examRunning || createK8sMutation.isPending}
                    data-testid="create-cluster-button"
                    onClick={handleCreateCluster}
                    className="gap-1.5"
                  >
                    <Play className="size-3.5" aria-hidden="true" />
                    {createK8sMutation.isPending ? 'Starting...' : 'Create cluster'}
                  </Button>
                </ExamGatedControl>
                {showCreateError && (
                  <CreateClusterErrorAlert
                    error={createK8sMutation.error}
                    onRetry={handleCreateCluster}
                    isRetrying={createK8sMutation.isPending}
                    retryDisabled={examRunning}
                  />
                )}
              </div>
            }
          />
        )}

        {!envQuery.isLoading && !envQuery.isError && k8s && (k8s.state !== 'absent' || activeJob !== null) && (
          <Card data-testid="k8s-card" className="rounded-lg shadow-none">
            <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
              <div className="flex items-center gap-2.5">
                <Layers className="size-4 text-muted-foreground" aria-hidden="true" />
                <CardTitle
                  ref={k8sCardHeadingRef}
                  role="heading"
                  aria-level={3}
                  tabIndex={-1}
                  data-testid="k8s-card-heading"
                  className="font-mono text-sm font-semibold"
                >
                  net-dojo-k8s
                </CardTitle>
              </div>
              <EnvStatusBadge
                state={
                  activeJob && !activeJob.isComplete && !activeJob.isError && !activeJob.isDisconnected
                    ? 'creating'
                    : k8s.state
                }
                labelOverride={k8sDisconnected ? 'Disconnected' : undefined}
                testId="k8s-status-badge"
              />
            </CardHeader>

            <CardContent className="space-y-4 text-sm">
              {k8s.state === 'error' && (
                <div
                  role="alert"
                  data-testid="k8s-error-banner"
                  className={cn('flex items-start gap-2 rounded-md border border-danger/30 p-3 text-xs', tone('dangerCardPanel'))}
                >
                  <AlertCircle className={cn('mt-0.5 size-4 shrink-0', tone('dangerCardPanelIcon'))} aria-hidden="true" />
                  <div className="space-y-0.5">
                    <p className="font-medium">{k8s.error ?? 'Kubernetes cluster creation failed.'}</p>
                    <p className="text-muted-foreground">
                      Check Docker and Environment checks, delete any partial cluster, then click Create cluster again.
                    </p>
                  </div>
                </div>
              )}

              {showCreateError && (
                <CreateClusterErrorAlert
                  error={createK8sMutation.error}
                  onRetry={handleCreateCluster}
                  isRetrying={createK8sMutation.isPending}
                  retryDisabled={examRunning}
                />
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Cluster</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-k8s</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Workstation</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-workstation</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Network</p>
                  <p className="font-mono text-xs text-foreground">net-dojo-kind</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Node image</p>
                  <p className="font-mono text-xs text-foreground [overflow-wrap:anywhere]">
                    {k8s.imageTag ?? '—'}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Started</p>
                  <p className="font-mono text-xs text-foreground">{formatStartedAt(k8s.startedAt)}</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">Memory</p>
                  <p className="font-mono text-xs text-foreground">~1.5 GB RAM</p>
                </div>
              </div>

              {activeJob && (
                <JobProgressPanel
                  label={jobPanelLabel}
                  startedAt={activeJob.startedAt}
                  events={activeJob.events}
                  currentStatus={activeJob.status}
                  isComplete={activeJob.isComplete}
                  isError={activeJob.isError}
                  isDisconnected={activeJob.isDisconnected}
                  errorMessage={activeJob.errorMessage}
                  onDismiss={handleDismissJob}
                  onRetry={handleCreateCluster}
                  onReconnect={handleReconnectJob}
                />
              )}
            </CardContent>

            <CardFooter className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              {(k8s.state === 'error' || (k8s.state === 'absent' && activeJob?.isError)) && (
                <ExamGatedControl gated={examRunning}>
                  <Button
                    ref={createClusterBtnRef}
                    type="button"
                    size="sm"
                    disabled={examRunning || createK8sMutation.isPending}
                    data-testid="create-cluster-button"
                    onClick={handleCreateCluster}
                    className="gap-1.5"
                  >
                    <Play className="size-3.5" aria-hidden="true" />
                    {createK8sMutation.isPending ? 'Starting...' : 'Create cluster'}
                  </Button>
                </ExamGatedControl>
              )}

              {k8s.state !== 'absent' && (
                <ExamGatedControl gated={examRunning}>
                  <Button
                    ref={deleteClusterBtnRef}
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={examRunning || k8s.state === 'creating'}
                    data-testid="delete-cluster-button"
                    onClick={() => openDeleteDialog('k8s')}
                    className="gap-1.5"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Delete cluster
                  </Button>
                </ExamGatedControl>
              )}
            </CardFooter>
          </Card>
        )}
      </section>

      <ConfirmDialog
        open={confirmEnv === 'sandbox'}
        onOpenChange={(open) => {
          if (!open) {
            deleteMutation.reset();
            setConfirmEnv(null);
          }
        }}
        title="Delete the sandbox?"
        description="This permanently removes the running sandbox container and its virtual network."
        removed={[
          <>Container <code className="font-mono text-foreground">net-dojo-sandbox</code></>,
          <>Network <code className="font-mono text-foreground">net-dojo-net</code></>,
          <>All active lab nodes and files under <code className="font-mono text-foreground">/srv/lab</code></>,
        ]}
        kept={['Lab progress, hints, and attempt history']}
        confirmLabel="Delete sandbox"
        pendingLabel="Deleting sandbox..."
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => deleteMutation.mutate('sandbox')}
        testId="delete-sandbox-dialog"
      />

      <ConfirmDialog
        open={confirmEnv === 'dind'}
        onOpenChange={(open) => {
          if (!open) {
            deleteMutation.reset();
            setConfirmEnv(null);
          }
        }}
        title="Delete Docker-in-Docker?"
        description="This permanently removes the Docker-in-Docker container, its internal network, and its image cache volume."
        removed={[
          <>Container <code className="font-mono text-foreground">net-dojo-dind</code></>,
          <>Network <code className="font-mono text-foreground">net-dojo-dind-net</code></>,
          <>Volume <code className="font-mono text-foreground">net-dojo-dind-cache</code></>,
        ]}
        kept={['Lab progress, hints, and attempt history']}
        confirmLabel="Delete dind"
        pendingLabel="Deleting dind..."
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => deleteMutation.mutate('dind')}
        testId="delete-dind-dialog"
      />

      <ConfirmDialog
        open={confirmEnv === 'k8s'}
        onOpenChange={(open) => {
          if (!open) {
            deleteMutation.reset();
            setConfirmEnv(null);
          }
        }}
        title="Delete the Kubernetes cluster?"
        description="This permanently removes the kind cluster, the workstation container, and the cluster network."
        removed={[
          <>Cluster <code className="font-mono text-foreground">net-dojo-k8s</code></>,
          <>Container <code className="font-mono text-foreground">net-dojo-workstation</code></>,
          <>Network <code className="font-mono text-foreground">net-dojo-kind</code></>,
        ]}
        kept={['Lab progress, hints, and attempt history']}
        confirmLabel="Delete cluster"
        pendingLabel="Deleting cluster..."
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => deleteMutation.mutate('k8s')}
        testId="delete-cluster-dialog"
      />
    </div>
  );
};
