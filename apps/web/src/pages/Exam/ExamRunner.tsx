import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Loader2, RotateCw, Send } from 'lucide-react';
import { EXAM_ERROR_CODES, type ExamSessionIncident, type ExamSessionView } from '@net-dojo/shared';
import { formatCheckSummary, LabCheckResultList } from '@/components/lab/LabCheckResultList.js';
import { LabMarkdown } from '@/components/lab/LabMarkdown.js';
import { tone } from '@/components/lab/tokens.js';
import { PageState } from '@/components/layout/PageState.js';
import { NodeTerminalPanel } from '@/components/terminal/index.js';
import { TopologyPanel } from '@/components/topology/index.js';
import { Button } from '@/components/ui/button.js';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs.js';
import { ApiRequestError, abandonExam, checkExamIncident, submitExam, switchExamIncident } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import { ConnectionLost } from './ConnectionLost.js';
import { Countdown } from './Countdown.js';
import { AbandonDialog, SubmitDialog } from './ExamConfirmDialogs.js';
import { withoutTitleHeading } from './format.js';

export interface ExamRunnerProps {
  session: ExamSessionView;
  fetchedAt: number;
  refetch: () => void;
  connectionLost: boolean;
  announce: (text: string) => void;
  onZero: (zero: boolean) => void;
  onAbandoned: () => void;
  focusHeadingOnMount?: boolean;
}

function incidentCheckStatus(inc: ExamSessionIncident): string {
  if (!inc.lastCheck || inc.lastCheck.checks.length === 0) return 'Not checked';
  return formatCheckSummary(inc.lastCheck.checks.length, inc.lastCheck.checks);
}

export const ExamRunner: React.FC<ExamRunnerProps> = ({
  session,
  fetchedAt,
  refetch,
  connectionLost,
  announce,
  onZero,
  onAbandoned,
  focusHeadingOnMount = false,
}) => {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'terminal' | 'topology'>('terminal');
  const [submitOpen, setSubmitOpen] = useState(false);
  const [abandonOpen, setAbandonOpen] = useState(false);
  const [examBusy, setExamBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [timeZero, setTimeZero] = useState(false);

  const resultsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const runnerHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (focusHeadingOnMount) {
      runnerHeadingRef.current?.focus();
    }
  }, [focusHeadingOnMount]);

  const currentIncident =
    session.incidents.find((inc) => inc.lab === session.current) ?? session.incidents[0]!;

  const switchMutation = useMutation({
    mutationFn: (lab: string) => switchExamIncident(lab),
    onMutate: () => {
      setActionError(null);
      setExamBusy(false);
    },
    onSuccess: (res) => {
      queryClient.setQueryData(queryKeys.exam.session(), res);
    },
    onError: (err) => setActionError(err),
  });

  const checkMutation = useMutation({
    mutationFn: () => checkExamIncident(),
    onMutate: () => {
      setActionError(null);
      setExamBusy(false);
    },
    onSuccess: async (res) => {
      const previousUpdatedAt = queryClient.getQueryState(queryKeys.exam.session())?.dataUpdatedAt;
      queryClient.setQueryData(
        queryKeys.exam.session(),
        (prev: unknown) => {
          if (!prev || typeof prev !== 'object') return prev;
          const data = prev as { session?: ExamSessionView | null; starting?: unknown };
          if (!data.session) return prev;
          return {
            ...data,
            session: {
              ...data.session,
              incidents: data.session.incidents.map((inc) =>
                inc.lab === res.lab ? { ...inc, lastCheck: { at: res.checkedAt, checks: res.checks } } : inc
              ),
            },
          };
        },
        previousUpdatedAt ? { updatedAt: previousUpdatedAt } : undefined
      );
      await queryClient.invalidateQueries({ queryKey: queryKeys.labs.topology(res.lab) });
      announce(formatCheckSummary(res.checks.length, res.checks));
      requestAnimationFrame(() => {
        resultsHeadingRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
        resultsHeadingRef.current?.focus();
      });
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.code === EXAM_ERROR_CODES.EXAM_BUSY) {
        setExamBusy(true);
      } else {
        setActionError(err);
      }
    },
  });

  const submitMutation = useMutation({
    mutationFn: () => submitExam(),
    onSuccess: (res) => {
      setSubmitOpen(false);
      queryClient.setQueryData(queryKeys.exam.session(), res);
      void queryClient.invalidateQueries({ queryKey: queryKeys.exam.results() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
    },
  });

  const abandonMutation = useMutation({
    mutationFn: () => abandonExam(),
    onSuccess: (res) => {
      setAbandonOpen(false);
      onAbandoned();
      queryClient.setQueryData(queryKeys.exam.session(), res);
      void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
    },
  });

  const handleCountdownZero = useCallback(
    (zero: boolean) => {
      setTimeZero(zero);
      onZero(zero);
    },
    [onZero]
  );

  const handleSwitch = (lab: string) => {
    if (lab === currentIncident.lab || switchMutation.isPending) return;
    switchMutation.mutate(lab);
  };

  const busyCheck = checkMutation.isPending || examBusy;

  return (
    <div data-testid="exam-runner" className="flex flex-col lg:h-dvh lg:flex-row lg:overflow-hidden">
      {/* Left column: sticky bar, incident list/select, incident details, Check */}
      <div
        data-testid="exam-incident-column"
        className="flex min-w-0 flex-col gap-5 px-4 pb-6 pt-0 lg:w-1/2 lg:overflow-y-auto lg:border-r lg:border-border xl:w-5/12 xl:max-w-[40rem]"
      >
        <div
          data-testid="exam-sticky-bar"
          className="sticky top-12 z-20 -mx-4 flex items-center justify-between gap-2 border-b border-border bg-background px-4 py-2.5 lg:top-0 lg:z-10"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">{session.title}</p>
            <Countdown
              remainingSeconds={session.remainingSeconds}
              fetchedAt={fetchedAt}
              active={session.status === 'active'}
              isEstimate={connectionLost}
              onZero={handleCountdownZero}
              onMark={announce}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="exam-submit-button"
              disabled={submitMutation.isPending || abandonMutation.isPending}
              onClick={() => {
                submitMutation.reset();
                setSubmitOpen(true);
              }}
              className="gap-1.5"
            >
              <Send className="size-3.5" aria-hidden="true" />
              <span>Submit</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="exam-abandon-button"
              disabled={submitMutation.isPending || abandonMutation.isPending}
              onClick={() => {
                abandonMutation.reset();
                setAbandonOpen(true);
              }}
            >
              Abandon
            </Button>
          </div>
        </div>

        {connectionLost && <ConnectionLost onRetry={refetch} />}

        {/* Below 1024px: select */}
        <div className="lg:hidden">
          <label htmlFor="exam-incident-select" className="mb-1.5 block text-xs font-medium text-muted-foreground">
            Incident
          </label>
          <select
            id="exam-incident-select"
            data-testid="exam-incident-select"
            value={currentIncident.lab}
            disabled={switchMutation.isPending}
            onChange={(e) => handleSwitch(e.target.value)}
            className="min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
          >
            {session.incidents.map((inc) => (
              <option key={inc.lab} value={inc.lab}>
                Incident {inc.slot} of {session.incidents.length} · {inc.title}
              </option>
            ))}
          </select>
        </div>

        {/* From 1024px: single-selection list of 8 incidents */}
        <div className="hidden lg:block">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Incidents</p>
          <ul
            aria-label="Exam incidents"
            data-testid="exam-incident-list"
            className="divide-y divide-border rounded-lg border border-border bg-card"
          >
            {session.incidents.map((inc) => {
              const selected = inc.lab === currentIncident.lab;
              return (
                <li key={inc.lab}>
                  <button
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    data-testid={`exam-incident-item-${inc.slot}`}
                    disabled={switchMutation.isPending}
                    onClick={() => handleSwitch(inc.lab)}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/50',
                      selected && 'bg-accent font-medium text-accent-foreground'
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="pt-0.5 font-mono text-xs text-muted-foreground">{inc.slot}</span>
                      <span className="line-clamp-2" title={inc.title}>
                        {inc.title}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">M{inc.module}</span>
                      <span>·</span>
                      <span>{incidentCheckStatus(inc)}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="space-y-2">
          <h1
            ref={runnerHeadingRef}
            tabIndex={-1}
            className="font-display text-2xl font-semibold tracking-tight text-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
          >
            {currentIncident.title}
          </h1>
          <p className="font-mono text-xs text-muted-foreground">
            Incident {currentIncident.slot} of {session.incidents.length} · Module {currentIncident.module} · Weight{' '}
            {currentIncident.weight}
          </p>
        </div>

        <section aria-labelledby="exam-objectives-heading" className="space-y-2">
          <h2 id="exam-objectives-heading" className="text-base font-semibold text-foreground">
            Objectives
          </h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            {currentIncident.objectives.map((obj, idx) => (
              <li key={idx}>{obj}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="exam-brief-heading" className="space-y-2">
          <h2 id="exam-brief-heading" className="text-base font-semibold text-foreground">
            Symptoms
          </h2>
          <LabMarkdown content={withoutTitleHeading(currentIncident.brief, currentIncident.title)} />
        </section>

        <div className="space-y-3">
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={busyCheck || switchMutation.isPending || timeZero}
            data-testid="exam-check-button"
            onClick={() => checkMutation.mutate()}
            className="gap-1.5"
          >
            {busyCheck ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
            )}
            <span>Check</span>
          </Button>

          {examBusy && (
            <div
              role="alert"
              data-testid="exam-busy-notice"
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 px-3 py-2 text-xs',
                tone('warningPanel')
              )}
            >
              <div className="flex items-center gap-2">
                <AlertTriangle aria-hidden="true" className={cn('size-4 shrink-0', tone('warningPanelIcon'))} />
                <span>Another exam action is running, try again in a moment.</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="exam-busy-retry"
                onClick={() => checkMutation.mutate()}
                className="gap-1.5"
              >
                <RotateCw className="size-3.5" aria-hidden="true" />
                Retry
              </Button>
            </div>
          )}

          {Boolean(actionError) && (
            <PageState variant="error" title="Action could not complete" error={actionError} />
          )}
        </div>

        {currentIncident.lastCheck && currentIncident.lastCheck.checks.length > 0 && (
          <LabCheckResultList
            checks={currentIncident.lastCheck.checks.map((c) => ({
              id: c.id,
              description: c.description ?? c.id,
              weight: c.weight,
            }))}
            results={currentIncident.lastCheck.checks}
            headingRef={resultsHeadingRef}
          />
        )}
      </div>

      {/* Right column: Terminal | Topology tabs for selected incident */}
      <div className="flex h-[75dvh] min-h-[24rem] flex-col border-t border-border bg-card lg:h-full lg:min-w-0 lg:flex-1 lg:border-t-0">
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'terminal' | 'topology')}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b border-border px-3 py-2">
            <TabsList>
              <TabsTrigger value="terminal" data-testid="tab-terminal">
                Terminal
              </TabsTrigger>
              <TabsTrigger value="topology" data-testid="tab-topology">
                Topology
              </TabsTrigger>
            </TabsList>
          </div>

          <div
            data-testid="panel-terminal"
            className={activeTab === 'terminal' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          >
            <NodeTerminalPanel
              nodes={currentIncident.nodes}
              started={session.status === 'active'}
              className="flex-1"
            />
          </div>

          <div
            data-testid="panel-topology"
            className={activeTab === 'topology' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          >
            <TopologyPanel
              labId={currentIncident.lab}
              started={session.status === 'active'}
              active={activeTab === 'topology'}
              className="flex-1"
            />
          </div>
        </Tabs>
      </div>

      <SubmitDialog
        open={submitOpen}
        onOpenChange={(open) => {
          if (!open) submitMutation.reset();
          setSubmitOpen(open);
        }}
        incidentCount={session.incidents.length}
        remainingSeconds={session.remainingSeconds}
        fetchedAt={fetchedAt}
        isPending={submitMutation.isPending}
        error={submitMutation.error}
        onConfirm={() => submitMutation.mutate()}
      />

      <AbandonDialog
        open={abandonOpen}
        onOpenChange={(open) => {
          if (!open) abandonMutation.reset();
          setAbandonOpen(open);
        }}
        isPending={abandonMutation.isPending}
        error={abandonMutation.error}
        onConfirm={() => abandonMutation.mutate()}
      />
    </div>
  );
};
