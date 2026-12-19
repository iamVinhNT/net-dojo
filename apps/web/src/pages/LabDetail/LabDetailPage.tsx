import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lightbulb,
  Loader2,
  Play,
  Server,
  Timer,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { EnvName, LabKind } from '@net-dojo/shared';
import { ConfirmDialog } from '@/components/layout/ConfirmDialog.js';
import { PageState } from '@/components/layout/PageState.js';
import { ExamGatedControl } from '@/components/lab/ExamGatedControl.js';
import { formatCheckSummary, LabCheckResultList } from '@/components/lab/LabCheckResultList.js';
import { LabMarkdown } from '@/components/lab/LabMarkdown.js';
import { tone } from '@/components/lab/tokens.js';
import { NodeTerminalPanel } from '@/components/terminal/index.js';
import { TopologyPanel } from '@/components/topology/index.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs.js';
import { useExamSession } from '@/pages/Exam/use-exam-session.js';
import {
  checkLab,
  getEnv,
  getLabDetail,
  getLabHint,
  getLabSolution,
  resetLab,
  startLab,
} from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';

const KIND_LABELS: Record<LabKind, string> = {
  guided: 'Guided',
  drill: 'Drill',
  incident: 'Incident',
};

/** Scrolls to and focuses content revealed below the fold (hint, solution), like Check results. */
function focusRevealed(elementId: string): void {
  const el = document.getElementById(elementId);
  el?.scrollIntoView({ behavior: 'auto', block: 'start' });
  el?.focus();
}

export const LabDetailPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'terminal' | 'topology'>('terminal');
  const [resetEpoch, setResetEpoch] = useState(0);
  const [hints, setHints] = useState<Array<{ level: number; hint: string }>>([]);
  const [solutionText, setSolutionText] = useState<string | null>(null);
  const [startConfirmOpen, setStartConfirmOpen] = useState(false);
  const [solutionDialogOpen, setSolutionDialogOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [progressSaveWarning, setProgressSaveWarning] = useState(false);

  const resultsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const restoredForRef = useRef<string | null>(null);

  const detailQuery = useQuery({
    queryKey: queryKeys.labs.detail(id),
    queryFn: () => getLabDetail(id),
    enabled: Boolean(id),
  });

  const envQuery = useQuery({
    queryKey: queryKeys.env.status(),
    queryFn: getEnv,
  });

  const examQuery = useExamSession(false);
  const examRunning =
    examQuery.data?.starting?.state === 'running' || examQuery.data?.session?.status === 'active';

  const lab = detailQuery.data;

  useEffect(() => {
    document.title = lab ? `${lab.title} · Net Dojo` : 'Lab · Net Dojo';
  }, [lab]);

  // Reset local revealed hints/solution when navigating to a different lab id
  useEffect(() => {
    setHints([]);
    setSolutionText(null);
    setActionError(null);
    setProgressSaveWarning(false);
    setActiveTab('terminal');
    restoredForRef.current = null;
  }, [id]);

  // F2: Restore previously unlocked hints (1..hintLevel) and solution after reload
  useEffect(() => {
    if (!lab || restoredForRef.current === lab.id) return;
    restoredForRef.current = lab.id;

    if (lab.attempt.hintLevel > 0) {
      const levels = ([1, 2, 3] as const).filter((lvl) => lvl <= lab.attempt.hintLevel);
      void Promise.all(levels.map((lvl) => getLabHint(lab.id, lvl).catch(() => null))).then((resList) => {
        const valid = resList
          .filter((r): r is NonNullable<typeof r> => r !== null)
          .map((r) => ({ level: r.level, hint: r.hint }))
          .sort((a, b) => a.level - b.level);
        if (valid.length > 0) setHints(valid);
      });
    }

    if (lab.attempt.solutionShown) {
      void getLabSolution(lab.id)
        .then((res) => setSolutionText(res.explanation))
        .catch(() => undefined);
    }
  }, [lab]);

  const invalidateAfterStateChange = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.labs.detail(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.labs.list() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.progress.summary() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.env.status() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.labs.topology(id) }),
    ]);
  };

  const startMutation = useMutation({
    mutationFn: () => startLab(id),
    onMutate: () => {
      setActionError(null);
      setProgressSaveWarning(false);
    },
    onSuccess: async () => {
      setStartConfirmOpen(false);
      setResetEpoch((e) => e + 1);
      await invalidateAfterStateChange();
      toast.success('Lab started.');
    },
    onError: (err) => {
      if (!startConfirmOpen) setActionError(err);
    },
  });

  const checkMutation = useMutation({
    mutationFn: () => checkLab(id),
    onMutate: () => {
      setActionError(null);
      setProgressSaveWarning(false);
    },
    onSuccess: async (res) => {
      const hasInfraError = res.checks.some((c) => c.error);
      const saveWarning = !hasInfraError && !res.progressSaved;
      setProgressSaveWarning(saveWarning);
      await invalidateAfterStateChange();
      if (saveWarning) {
        toast.warning('Checks ran, but your progress could not be saved.');
      } else if (res.allPassed) {
        toast.success('All checks passed.');
      }
      requestAnimationFrame(() => {
        resultsHeadingRef.current?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
        resultsHeadingRef.current?.focus();
      });
    },
    onError: (err) => setActionError(err),
  });

  const hintMutation = useMutation({
    mutationFn: (level: 1 | 2 | 3) => getLabHint(id, level),
    onMutate: () => setActionError(null),
    onSuccess: async (res) => {
      setHints((prev) => {
        if (prev.some((h) => h.level === res.level)) return prev;
        return [...prev, { level: res.level, hint: res.hint }].sort((a, b) => a.level - b.level);
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.labs.detail(id) });
      // The hint renders below the lesson; move focus there so it is seen and announced.
      requestAnimationFrame(() => focusRevealed(`lab-hint-${res.level}`));
    },
    onError: (err) => setActionError(err),
  });

  const solutionMutation = useMutation({
    mutationFn: () => getLabSolution(id),
    onSuccess: async (res) => {
      setSolutionText(res.explanation);
      setSolutionDialogOpen(false);
      await invalidateAfterStateChange();
      requestAnimationFrame(() => focusRevealed('solution-heading'));
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => resetLab(id),
    onMutate: () => setProgressSaveWarning(false),
    onSuccess: async () => {
      setResetDialogOpen(false);
      setResetEpoch((e) => e + 1);
      await invalidateAfterStateChange();
      toast.success('Lab reset to start state.');
    },
  });

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4 p-4 sm:py-6" data-testid="lab-detail-loading">
        <PageState variant="loading" label="Loading lab">
          <Skeleton className="h-8 w-64 motion-reduce:animate-none" />
          <Skeleton className="h-12 w-full motion-reduce:animate-none" />
          <Skeleton className="h-64 w-full motion-reduce:animate-none" />
        </PageState>
      </div>
    );
  }

  if (detailQuery.isError) {
    return (
      <div className="space-y-4 p-4 sm:py-6" data-testid="lab-detail-error">
        <PageState
          variant="error"
          title="Could not load this lab"
          error={detailQuery.error}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  if (!lab) {
    return (
      <div className="space-y-4 p-4 sm:py-6" data-testid="lab-detail-empty">
        <PageState
          variant="empty"
          title="Lab not found"
          message="This lab does not exist in the catalog."
          action={
            <Button asChild variant="outline" size="sm">
              <NavLink to="/labs">Go to Labs</NavLink>
            </Button>
          }
        />
      </div>
    );
  }

  const anyBusy =
    startMutation.isPending ||
    checkMutation.isPending ||
    hintMutation.isPending ||
    solutionMutation.isPending ||
    resetMutation.isPending;

  const nextHintLevel = Math.min(3, lab.attempt.hintLevel + 1) as 1 | 2 | 3;
  const hintButtonLabel =
    lab.attempt.hintLevel >= 3 ? 'All hints shown' : `Hint ${nextHintLevel} of 3`;

  // Fallback until sh-api adds `env` to LabSummary/LabDetailResponse in packages/shared.
  const labEnv: EnvName =
    lab.env ??
    (lab.module === 11
      ? 'dind'
      : lab.module === 12
        ? 'k8s'
        : 'sandbox');
  const hasTopology = labEnv === 'sandbox';
  const terminalNodes =
    lab.nodes.length > 0
      ? lab.nodes
      : labEnv === 'dind'
        ? ['dind']
        : labEnv === 'k8s'
          ? ['workstation']
          : [];

  const envReady =
    labEnv === 'k8s'
      ? envQuery.data?.k8s.state === 'running'
      : labEnv === 'dind'
        ? envQuery.data?.dind.state !== 'error'
        : true;
  const startNeedsEnvSetup = !lab.attempt.started && envQuery.data !== undefined && !envReady;

  const sandboxRunning = envQuery.data?.sandbox.state === 'running';
  const dindRunning = envQuery.data?.dind.state === 'running';
  const k8sRunning = envQuery.data?.k8s.state === 'running';
  const needsStartConfirm =
    lab.attempt.started ||
    (labEnv === 'sandbox' && sandboxRunning) ||
    (labEnv === 'dind' && dindRunning) ||
    (labEnv === 'k8s' && k8sRunning);

  const k8sState = envQuery.data?.k8s.state;
  const liveCheckStatusText = checkMutation.isPending
    ? 'Running checks...'
    : startNeedsEnvSetup && !examRunning
      ? labEnv === 'k8s'
        ? k8sState === 'creating'
          ? 'Kubernetes cluster is being created. Check progress on Environment.'
          : k8sState === 'error'
            ? 'Kubernetes cluster is in an error state. Check Environment first.'
            : 'Kubernetes cluster is not running. Create it on Environment first.'
        : 'Docker-in-Docker is in an error state. Check Environment first.'
      : lab.attempt.lastResult && lab.attempt.lastResult.length > 0
        ? formatCheckSummary(lab.checks.length, lab.attempt.lastResult)
        : '';

  return (
    <div
      data-testid="lab-detail-page"
      className="flex flex-col lg:h-dvh lg:flex-row lg:overflow-hidden"
    >
      {/* Left column: title, toolbar (sticky only >=1024px), lesson, checks, hints, solution */}
      <div
        data-testid="lab-lesson-column"
        className="flex min-w-0 flex-col gap-5 p-4 sm:py-6 lg:w-1/2 lg:overflow-y-auto lg:border-r lg:border-border xl:w-5/12 xl:max-w-[40rem]"
      >
        <div className="space-y-2">
          <NavLink
            to="/labs"
            className="inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            All labs
          </NavLink>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              {lab.title}
            </h1>
            {lab.passed && (
              <Badge
                data-testid="lab-passed-badge"
                variant="secondary"
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-xs font-medium',
                  lab.assisted
                    ? tone('badgeAssisted')
                    : tone('badgeCompleted')
                )}
              >
                {lab.assisted ? 'Completed with help' : 'Passed'}
              </Badge>
            )}
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            Module {lab.module} · {KIND_LABELS[lab.kind]} · Level {lab.level} · {lab.minutes} min
          </p>
        </div>

        {examRunning && (
          <div
            role="status"
            data-testid="lab-exam-running-banner"
            className={cn(
              'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 px-3 py-2 text-xs',
              tone('warningPanel')
            )}
          >
            <div className="flex items-center gap-2">
              <Timer className={cn('size-4 shrink-0', tone('warningPanelIcon'))} aria-hidden="true" />
              <span className="font-medium">An exam is running.</span>
            </div>
            <NavLink to="/exam" className="font-medium text-link underline-offset-4 hover:underline">
              Return to exam
            </NavLink>
          </div>
        )}

        {/* Lab toolbar: in flow below 1024px, sticky on solid bg-background from 1024px */}
        <div
          data-testid="lab-toolbar-wrapper"
          className="space-y-1.5 bg-background lg:sticky lg:top-0 lg:z-10"
        >
          <div
            data-testid="lab-toolbar"
            className="-mx-4 flex flex-wrap items-center gap-1.5 border-y border-border bg-background px-4 py-2.5"
          >
            {startNeedsEnvSetup && !examRunning ? (
              <Button asChild variant="outline" size="sm" data-testid="lab-start-env-link" className="gap-1.5 px-2.5">
                <NavLink to="/environment">
                  <Server className="size-3.5" aria-hidden="true" />
                  <span>Go to Environment</span>
                </NavLink>
              </Button>
            ) : (
              <ExamGatedControl gated={examRunning}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={anyBusy || examRunning}
                  data-testid="lab-start-button"
                  onClick={() => {
                    startMutation.reset();
                    if (needsStartConfirm) {
                      setStartConfirmOpen(true);
                    } else {
                      startMutation.mutate();
                    }
                  }}
                  className="gap-1.5 px-2.5"
                >
                  {startMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  ) : (
                    <Play className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{lab.attempt.started ? 'Restart lab' : 'Start lab'}</span>
                </Button>
              </ExamGatedControl>
            )}

            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={anyBusy || !lab.attempt.started}
              data-testid="lab-check-button"
              onClick={() => checkMutation.mutate()}
              className="gap-1.5 px-2.5"
            >
              {checkMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
              )}
              <span>Check</span>
            </Button>

            <ExamGatedControl gated={examRunning}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={anyBusy || examRunning || !lab.attempt.started || lab.attempt.hintLevel >= 3}
                data-testid="lab-hint-button"
                onClick={() => hintMutation.mutate(nextHintLevel)}
                className="gap-1.5 px-2.5"
              >
                <Lightbulb className="size-3.5" aria-hidden="true" />
                <span>{hintButtonLabel}</span>
              </Button>
            </ExamGatedControl>

            <ExamGatedControl gated={examRunning}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={anyBusy || examRunning}
                data-testid="lab-solution-button"
                onClick={() => {
                  solutionMutation.reset();
                  setSolutionDialogOpen(true);
                }}
                className="gap-1.5 px-2.5"
              >
                <KeyRound className="size-3.5" aria-hidden="true" />
                <span>Solution</span>
              </Button>
            </ExamGatedControl>

            <ExamGatedControl gated={examRunning}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={anyBusy || examRunning || !lab.attempt.started}
                data-testid="lab-reset-button"
                onClick={() => {
                  resetMutation.reset();
                  setResetDialogOpen(true);
                }}
                className="gap-1.5 px-2.5"
              >
                <Undo2 className="size-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
            </ExamGatedControl>
          </div>

          <div
            role="status"
            data-testid="lab-check-live-status"
            className="min-h-4 text-xs font-medium text-muted-foreground"
          >
            {liveCheckStatusText}
          </div>
        </div>

        {Boolean(actionError) && (
          <PageState
            variant="error"
            title="Action could not complete"
            error={actionError}
          />
        )}

        <section aria-labelledby="objectives-heading" className="space-y-2">
          <h2 id="objectives-heading" className="text-base font-semibold text-foreground">
            Learning objectives
          </h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            {lab.objectives.map((obj, idx) => (
              <li key={idx}>{obj}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="lesson-heading" className="space-y-2">
          <h2 id="lesson-heading" className="text-base font-semibold text-foreground">
            Lesson
          </h2>
          <LabMarkdown content={lab.lesson} />
        </section>

        {lab.attempt.lastResult && lab.attempt.lastResult.length > 0 && (
          <LabCheckResultList
            checks={lab.checks}
            results={lab.attempt.lastResult}
            headingRef={resultsHeadingRef}
            progressSaveWarning={progressSaveWarning}
          />
        )}

        {hints.length > 0 && (
          <section aria-labelledby="hints-heading" className="space-y-2" data-testid="lab-hints-section">
            <h2 id="hints-heading" className="text-base font-semibold text-foreground">
              Hints
            </h2>
            <div className="space-y-2">
              {hints.map((h) => (
                <div
                  key={h.level}
                  id={`lab-hint-${h.level}`}
                  role="group"
                  aria-label={`Hint ${h.level} of 3`}
                  tabIndex={-1}
                  data-testid={`lab-hint-${h.level}`}
                  className="scroll-mt-24 rounded-lg border border-border bg-card p-3 text-sm outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
                >
                  <p className="text-xs font-semibold text-muted-foreground">Hint {h.level} of 3</p>
                  <p className="mt-1 leading-relaxed text-foreground">{h.hint}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {solutionText && (
          <section aria-labelledby="solution-heading" className="space-y-2" data-testid="lab-solution-section">
            <h2
              id="solution-heading"
              tabIndex={-1}
              className="scroll-mt-24 text-base font-semibold text-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
            >
              Reference solution
            </h2>
            <div className="rounded-lg border border-border bg-card p-4">
              <LabMarkdown content={solutionText} />
            </div>
          </section>
        )}
      </div>

      {/* Right column: Terminal + Topology tabs (Topology hidden when lab has no topology); panels remain mounted */}
      <div className="flex h-[75dvh] min-h-[24rem] flex-col border-t border-border bg-card lg:h-full lg:min-w-0 lg:flex-1 lg:border-t-0">
        <Tabs
          value={hasTopology ? activeTab : 'terminal'}
          onValueChange={(v) => setActiveTab(v as 'terminal' | 'topology')}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b border-border px-3 py-2">
            <TabsList>
              <TabsTrigger value="terminal" data-testid="tab-terminal">
                Terminal
              </TabsTrigger>
              {hasTopology && (
                <TabsTrigger value="topology" data-testid="tab-topology">
                  Topology
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          <div
            data-testid="panel-terminal"
            className={!hasTopology || activeTab === 'terminal' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          >
            <NodeTerminalPanel
              nodes={terminalNodes}
              env={labEnv}
              started={lab.attempt.started && !examRunning}
              examRunning={examRunning}
              resetEpoch={resetEpoch}
              className="flex-1"
            />
          </div>

          {hasTopology && (
            <div
              data-testid="panel-topology"
              className={activeTab === 'topology' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
            >
              <TopologyPanel
                labId={lab.id}
                started={lab.attempt.started && !examRunning}
                hasTopology={hasTopology}
                examRunning={examRunning}
                active={activeTab === 'topology'}
                className="flex-1"
              />
            </div>
          )}
        </Tabs>
      </div>

      <ConfirmDialog
        open={startConfirmOpen}
        onOpenChange={(open) => {
          if (!open) startMutation.reset();
          setStartConfirmOpen(open);
        }}
        title={lab.attempt.started ? 'Restart the lab?' : 'Start this lab?'}
        description={
          labEnv === 'dind'
            ? lab.attempt.started
              ? 'Restarting removes all containers and user networks inside net-dojo-dind and re-runs lab setup.'
              : 'Starting resets the workload inside net-dojo-dind and runs lab setup.'
            : labEnv === 'k8s'
              ? lab.attempt.started
                ? 'Restarting deletes and recreates this lab’s lab-* namespaces and re-runs lab setup.'
                : 'Starting resets this lab’s lab-* namespaces in net-dojo-k8s and runs lab setup.'
              : lab.attempt.started
                ? 'Restarting recreates the sandbox container from the start of the lab.'
                : 'Another lab is currently running in the sandbox. Starting this lab replaces it.'
        }
        removed={
          labEnv === 'dind'
            ? [
                <>
                  Containers and user networks inside{' '}
                  <code className="font-mono text-foreground">net-dojo-dind</code> are removed
                </>,
                <>Open terminal sessions close</>,
              ]
            : labEnv === 'k8s'
              ? [
                  <>
                    This lab’s <code className="font-mono text-foreground">lab-*</code> namespaces
                    are deleted and recreated
                  </>,
                  <>Open terminal sessions close</>,
                ]
              : [
                  <>
                    Container <code className="font-mono text-foreground">net-dojo-sandbox</code> is
                    recreated
                  </>,
                  <>Open terminal sessions close</>,
                  <>Any unsaved configuration or files inside the sandbox nodes are lost</>,
                ]
        }
        kept={
          labEnv === 'dind'
            ? [
                <>
                  Image cache inside{' '}
                  <code className="font-mono text-foreground">net-dojo-dind-cache</code>
                </>,
                'Your passed status, hints, and attempt history',
              ]
            : labEnv === 'k8s'
              ? [
                  <>
                    Cluster <code className="font-mono text-foreground">net-dojo-k8s</code> and all
                    other namespaces
                  </>,
                  'Your passed status, hints, and attempt history',
                ]
              : ['Your passed status, hints, and attempt history']
        }
        confirmLabel={lab.attempt.started ? 'Restart lab' : 'Start lab'}
        pendingLabel="Starting lab..."
        isPending={startMutation.isPending}
        error={startMutation.error}
        onConfirm={() => startMutation.mutate()}
        testId="lab-start-dialog"
      />

      <ConfirmDialog
        open={solutionDialogOpen}
        onOpenChange={(open) => {
          if (!open) solutionMutation.reset();
          setSolutionDialogOpen(open);
        }}
        title="Reveal the solution?"
        description="Viewing the reference solution marks this attempt as completed with help."
        confirmLabel="Reveal solution"
        pendingLabel="Loading solution..."
        isPending={solutionMutation.isPending}
        error={solutionMutation.error}
        onConfirm={() => solutionMutation.mutate()}
        testId="lab-solution-dialog"
      />

      <ConfirmDialog
        open={resetDialogOpen}
        onOpenChange={(open) => {
          if (!open) resetMutation.reset();
          setResetDialogOpen(open);
        }}
        title="Reset the lab?"
        description={
          labEnv === 'dind'
            ? 'This removes all containers and user networks inside net-dojo-dind and re-runs lab setup.'
            : labEnv === 'k8s'
              ? 'This deletes and recreates this lab’s lab-* namespaces and re-runs lab setup.'
              : 'This recreates the lab topology from its initial state.'
        }
        removed={
          labEnv === 'dind'
            ? [
                <>
                  Containers and user networks inside{' '}
                  <code className="font-mono text-foreground">net-dojo-dind</code> are removed
                </>,
              ]
            : labEnv === 'k8s'
              ? [
                  <>
                    This lab’s <code className="font-mono text-foreground">lab-*</code> namespaces
                    are deleted and recreated
                  </>,
                ]
              : [
                  <>
                    Container <code className="font-mono text-foreground">net-dojo-sandbox</code> is
                    recreated
                  </>,
                  <>Open terminal sessions close</>,
                  <>Any configuration or files inside {lab.nodes.join(', ')} are lost</>,
                ]
        }
        kept={
          labEnv === 'dind'
            ? [
                <>
                  Image cache inside{' '}
                  <code className="font-mono text-foreground">net-dojo-dind-cache</code>
                </>,
                'Open terminal sessions stay open',
                'Your passed status, hints, and attempt history',
              ]
            : labEnv === 'k8s'
              ? [
                  <>
                    Cluster <code className="font-mono text-foreground">net-dojo-k8s</code> and all
                    other namespaces
                  </>,
                  'Open terminal sessions stay open',
                  'Your passed status, hints, and attempt history',
                ]
              : ['Your passed status, hints, and attempt history']
        }
        confirmLabel="Reset lab"
        pendingLabel="Resetting lab..."
        isPending={resetMutation.isPending}
        error={resetMutation.error}
        onConfirm={() => resetMutation.mutate()}
        testId="lab-reset-dialog"
      />
    </div>
  );
};
