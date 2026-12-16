import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, ChevronRight, History, Loader2, Play, RotateCw, X } from 'lucide-react';
import type { ExamSessionResponse, MockSummary } from '@net-dojo/shared';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState } from '@/components/layout/PageState.js';
import { tone } from '@/components/lab/tokens.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.js';
import { Progress } from '@/components/ui/progress.js';
import { getExamResults, getMocks, startExam } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import { attemptNumber } from '@/pages/Result/helpers.js';
import { ConnectionLost } from './ConnectionLost.js';
import { ExamStartDialog } from './ExamStartDialog.js';
import { formatAttemptDate, formatScore } from './format.js';

export interface ExamHomeProps {
  data: ExamSessionResponse;
  onStartRequested: (requested: boolean) => void;
  connectionLost: boolean;
  onRetry: () => void;
  abandonedNotice: boolean;
  onDismissAbandoned: () => void;
}

function moduleRangeLabel(mock: MockSummary): string {
  if (mock.incidents.length === 0) return '';
  const modules = mock.incidents.map((i) => i.module);
  const min = Math.min(...modules);
  const max = Math.max(...modules);
  return min === max ? `module ${min}` : `modules ${min}–${max}`;
}

export const ExamHome: React.FC<ExamHomeProps> = ({
  data,
  onStartRequested,
  connectionLost,
  onRetry,
  abandonedNotice,
  onDismissAbandoned,
}) => {
  const queryClient = useQueryClient();
  const [selectedMock, setSelectedMock] = useState<MockSummary | null>(null);
  const abandonedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (abandonedNotice && document.activeElement === document.body) {
      abandonedRef.current?.focus();
    }
  }, [abandonedNotice]);

  const mocksQuery = useQuery({
    queryKey: queryKeys.exam.mocks(),
    queryFn: getMocks,
  });

  const resultsQuery = useQuery({
    queryKey: queryKeys.exam.results(),
    queryFn: getExamResults,
  });

  const startMutation = useMutation({
    mutationFn: (mockId: string) => startExam(mockId),
    onSuccess: (res) => {
      setSelectedMock(null);
      onDismissAbandoned();
      onStartRequested(true);
      queryClient.setQueryData(queryKeys.exam.session(), res);
      void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
    },
  });

  const starting = data.starting;
  const startingRunning = starting?.state === 'running';
  const startingFailed = starting?.state === 'failed';
  const mocks = mocksQuery.data ?? [];
  const results = resultsQuery.data?.results ?? [];

  const handleStartAgain = () => {
    if (!starting) return;
    const found = mocks.find((m) => m.id === starting.mock);
    if (found) {
      startMutation.reset();
      setSelectedMock(found);
    } else {
      startMutation.mutate(starting.mock);
    }
  };

  return (
    <div data-testid="exam-home" className="mx-auto max-w-4xl space-y-6 p-4 sm:py-6">
      <PageHeader
        title="Exam"
        description="Timed incident exam: 8 faults live in one sandbox, 60 minutes, pass at 70%."
      />

      {connectionLost && <ConnectionLost onRetry={onRetry} />}

      {abandonedNotice && (
        <div
          ref={abandonedRef}
          tabIndex={-1}
          role="status"
          data-testid="exam-abandoned-notice"
          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm text-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        >
          <span>Exam abandoned. Nothing was graded or kept.</span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss notice" onClick={onDismissAbandoned}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {startingRunning && starting && (
        <Card data-testid="exam-start-progress" className="gap-0 py-0">
          <CardContent className="space-y-3 p-5">
            <div className="flex items-center gap-2">
              <Loader2 aria-hidden="true" className="size-4 animate-spin text-foreground motion-reduce:animate-none" />
              <h2 className="text-base font-semibold text-foreground">Setting up {starting.mock}</h2>
            </div>
            <Progress
              aria-label="Exam setup progress"
              value={Math.round((starting.done / starting.total) * 100)}
              max={100}
              className="h-2"
            />
            <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
              Building incident {Math.min(starting.done + 1, starting.total)} of {starting.total}
            </p>
          </CardContent>
        </Card>
      )}

      {startingFailed && starting && (
        <div
          role="alert"
          data-testid="exam-start-failed"
          className="rounded-lg border border-danger/40 bg-card p-4 text-card-foreground"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className={cn('mt-0.5 size-5 shrink-0', tone('statusDangerIcon'))} aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <h2 className={cn('text-base font-semibold', tone('dangerText'))}>Could not start {starting.mock}</h2>
              <p className="text-sm text-foreground">
                {starting.error ?? 'The sandbox failed to build all 8 incident topologies.'}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={handleStartAgain} className="gap-1.5">
                <RotateCw className="size-3.5" aria-hidden="true" />
                Start again
              </Button>
            </div>
          </div>
        </div>
      )}

      <section aria-labelledby="mocks-heading" className="space-y-3">
        <h2 id="mocks-heading" className="text-base font-semibold text-foreground">
          Mock exams
        </h2>

        {mocksQuery.isLoading ? (
          <PageState variant="loading" label="Loading mock exams" />
        ) : mocksQuery.isError ? (
          <PageState
            variant="error"
            title="Could not load mock exams"
            error={mocksQuery.error}
            onRetry={() => void mocksQuery.refetch()}
          />
        ) : mocks.length === 0 ? (
          <PageState variant="empty" message="No mock exams are available yet." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {mocks.map((mock) => {
              const modRange = moduleRangeLabel(mock);
              return (
                <Card key={mock.id} data-testid={`mock-card-${mock.id}`} className="gap-0 py-0">
                  <CardHeader className="pb-2 pt-5">
                    <div className="flex items-baseline justify-between gap-2">
                      <CardTitle className="text-base font-semibold text-foreground">{mock.title}</CardTitle>
                      <span className="font-mono text-xs text-muted-foreground">{mock.id}</span>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 pb-5">
                    <p className="font-mono text-xs text-muted-foreground">
                      {mock.minutes} min · {mock.incidents.length} incidents · pass at {mock.passPercent}%
                      {modRange ? ` · ${modRange}` : ''}
                    </p>
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={startingRunning}
                      data-testid={`mock-start-${mock.id}`}
                      onClick={() => {
                        startMutation.reset();
                        setSelectedMock(mock);
                      }}
                      className="gap-1.5"
                    >
                      <Play className="size-3.5" aria-hidden="true" />
                      Start
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="past-attempts-heading" className="space-y-3">
        <div className="flex items-center gap-2">
          <History className="size-4 text-muted-foreground" aria-hidden="true" />
          <h2 id="past-attempts-heading" className="text-base font-semibold text-foreground">
            Past attempts
          </h2>
        </div>

        {resultsQuery.isLoading ? (
          <PageState variant="loading" label="Loading past attempts" />
        ) : resultsQuery.isError ? (
          <PageState
            variant="error"
            title="Could not load past attempts"
            error={resultsQuery.error}
            onRetry={() => void resultsQuery.refetch()}
          />
        ) : results.length === 0 ? (
          <PageState variant="empty" message="No past exam attempts yet." />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card" data-testid="exam-past-attempts">
            {results.map((attempt, idx) => {
              const n = attemptNumber(results.length, idx);
              return (
                <li key={`${attempt.finishedAt}-${n}`}>
                  <Link
                    to={`/exam/results/${n}`}
                    data-testid={`past-attempt-${n}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm transition-colors hover:bg-accent/50"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">#{n}</span>
                        <span className="font-medium text-foreground">{attempt.mock}</span>
                        <span className="text-xs text-muted-foreground">
                          {attempt.reason === 'time' ? 'Time ran out' : 'Submitted'}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">{formatAttemptDate(attempt.finishedAt)}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                        {formatScore(attempt.score)}
                      </span>
                      <Badge
                        variant="secondary"
                        className={cn(
                          'gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium',
                          attempt.pass ? tone('badgeCompleted') : 'border border-danger/40 bg-danger/10 text-danger'
                        )}
                      >
                        {attempt.pass && <CheckCircle2 className="size-3" aria-hidden="true" />}
                        {attempt.pass ? 'Passed' : 'Not passed'}
                      </Badge>
                      <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ExamStartDialog
        mock={selectedMock}
        isPending={startMutation.isPending}
        error={startMutation.error}
        onOpenChange={(open) => {
          if (!open) {
            startMutation.reset();
            setSelectedMock(null);
          }
        }}
        onConfirm={() => {
          if (selectedMock) startMutation.mutate(selectedMock.id);
        }}
      />
    </div>
  );
};
