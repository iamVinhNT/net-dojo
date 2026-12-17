import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, ChevronDown, ChevronRight, XCircle } from 'lucide-react';
import { MOCK_INCIDENTS, MOCK_MINUTES, MOCK_PASS_PERCENT, type MockSummary } from '@net-dojo/shared';
import { LabCheckResultList } from '@/components/lab/LabCheckResultList.js';
import { tone } from '@/components/lab/tokens.js';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState } from '@/components/layout/PageState.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent } from '@/components/ui/card.js';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible.js';
import { getExamResults, getMocks, startExam } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import { ExamStartDialog } from '@/pages/Exam/ExamStartDialog.js';
import { formatAttemptDate, formatDuration, formatScore } from '@/pages/Exam/format.js';
import { incidentVerdict, resultByAttemptNumber, resultElapsedSeconds } from './helpers.js';

export const ResultPage: React.FC = () => {
  const { n: rawN = '' } = useParams<{ n: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const attemptN = Number(rawN);
  const [openSlots, setOpenSlots] = useState<Record<number, boolean>>({});
  const [startDialogMock, setStartDialogMock] = useState<MockSummary | null>(null);

  const resultsQuery = useQuery({
    queryKey: queryKeys.exam.results(),
    queryFn: getExamResults,
  });

  const mocksQuery = useQuery({
    queryKey: queryKeys.exam.mocks(),
    queryFn: getMocks,
  });

  const startMutation = useMutation({
    mutationFn: (mockId: string) => startExam(mockId),
    onSuccess: (res) => {
      setStartDialogMock(null);
      queryClient.setQueryData(queryKeys.exam.session(), res);
      void queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
      navigate('/exam');
    },
  });

  useEffect(() => {
    document.title = 'Exam result · Net Dojo';
  }, []);

  if (resultsQuery.isLoading) {
    return (
      <div data-testid="result-page" className="mx-auto max-w-4xl space-y-6 p-4 sm:py-6">
        <PageHeader title="Exam result" description="Graded incident exam summary." />
        <PageState variant="loading" label="Loading exam result" />
      </div>
    );
  }

  if (resultsQuery.isError) {
    return (
      <div data-testid="result-page" className="mx-auto max-w-4xl space-y-6 p-4 sm:py-6">
        <PageHeader title="Exam result" description="Graded incident exam summary." />
        <PageState
          variant="error"
          title="Could not load exam results"
          error={resultsQuery.error}
          onRetry={() => void resultsQuery.refetch()}
        />
      </div>
    );
  }

  const results = resultsQuery.data?.results ?? [];
  const result = resultByAttemptNumber(results, attemptN);

  if (!result) {
    return (
      <div data-testid="result-page" className="mx-auto max-w-4xl space-y-6 p-4 sm:py-6">
        <PageHeader title="Exam result" description="Graded incident exam summary." />
        <PageState
          variant="empty"
          title="Result not found"
          message="This exam attempt does not exist."
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/exam">Back to Exam</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const elapsed = resultElapsedSeconds(result);

  return (
    <div data-testid="result-page" className="mx-auto max-w-4xl space-y-6 p-4 sm:py-6">
      <PageHeader
        title="Exam result"
        description={`Attempt #${attemptN} · ${result.mock} · ${formatAttemptDate(result.finishedAt)}`}
      />

      {/* Summary card */}
      <Card data-testid="result-summary" className="gap-0 py-0">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <span
                data-testid="result-score"
                className="font-display text-2xl font-semibold tracking-tight tabular-nums text-foreground"
              >
                {formatScore(result.score)}
              </span>
              <Badge
                data-testid="result-verdict"
                variant="secondary"
                className={cn(
                  'gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium',
                  result.pass ? tone('resultBadgePassed') : tone('resultBadgeFailed')
                )}
              >
                {result.pass ? (
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                ) : (
                  <XCircle className="size-3.5" aria-hidden="true" />
                )}
                {result.pass ? 'Passed' : 'Not passed'}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">Pass threshold: {result.passPercent}%</p>
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:text-right">
            <div>
              <dt className="text-muted-foreground">End reason</dt>
              <dd data-testid="result-reason" className="font-medium text-foreground">
                {result.reason === 'time' ? 'Time ran out' : 'Submitted'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Time used</dt>
              <dd className="font-mono font-medium tabular-nums text-foreground">{formatDuration(elapsed)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {/* 8 expandable incident rows */}
      <section aria-labelledby="result-incidents-heading" className="space-y-3">
        <h2 id="result-incidents-heading" className="text-base font-semibold text-foreground">
          Incidents
        </h2>
        <p className="text-sm text-muted-foreground" data-testid="result-scoring-note">
          Only checks that need a fix earn points; breaking something that already worked sets the incident to 0%.
        </p>
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {result.incidents.map((inc) => {
            const isOpen = Boolean(openSlots[inc.slot]);
            const verdict = incidentVerdict(inc);
            return (
              <Collapsible
                key={inc.lab}
                open={isOpen}
                onOpenChange={(open) => setOpenSlots((prev) => ({ ...prev, [inc.slot]: open }))}
                data-testid={`result-incident-${inc.slot}`}
              >
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-sm transition-colors hover:bg-accent/50"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isOpen ? (
                        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      )}
                      <span className="font-mono text-xs text-muted-foreground">{inc.slot}</span>
                      <span className="font-mono text-xs text-muted-foreground">M{inc.module}</span>
                      <span title={inc.title} className="truncate font-medium text-foreground">
                        {inc.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="font-mono text-muted-foreground">Weight {inc.weight}</span>
                      <span className="font-mono font-semibold tabular-nums text-foreground">
                        {formatScore(inc.score)}
                      </span>
                      <Badge
                        variant="secondary"
                        className={cn(
                          'rounded-full px-2 py-0.5 text-xs font-medium',
                          {
                            Passed: tone('resultBadgePassed'),
                            Partial: tone('resultBadgePartial'),
                            'Not fixed': tone('resultBadgeFailed'),
                            'Broke a working part': tone('resultBadgeFailed'),
                          }[verdict]
                        )}
                      >
                        {verdict}
                      </Badge>
                    </div>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-4 border-t border-border bg-background/50 px-4 py-4">
                  {verdict === 'Broke a working part' ? (
                    <p className="text-sm text-foreground" data-testid={`result-guard-note-${inc.slot}`}>
                      A check that guards what already worked failed, so this incident scores 0%.
                    </p>
                  ) : null}
                  <LabCheckResultList
                    idSuffix={`incident-${inc.slot}`}
                    headingLabel={`Incident ${inc.slot} check results`}
                    checks={inc.checks.map((c) => ({
                      id: c.id,
                      description: c.description ?? c.id,
                      weight: c.weight,
                    }))}
                    results={inc.checks}
                  />
                  <div>
                    <Link
                      to={`/labs#module-${inc.module}`}
                      className="text-xs font-medium text-link underline-offset-4 hover:underline"
                    >
                      Review module {inc.module}
                    </Link>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            );
          })}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link to="/exam">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Back to Exam
          </Link>
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          data-testid="result-start-again"
          onClick={() => {
            startMutation.reset();
            const found = mocksQuery.data?.find((m) => m.id === result.mock);
            setStartDialogMock(
              found ?? {
                id: result.mock,
                title: result.mock,
                minutes: MOCK_MINUTES,
                passPercent: result.passPercent || MOCK_PASS_PERCENT,
                incidents: result.incidents.slice(0, MOCK_INCIDENTS).map((inc) => ({
                  slot: inc.slot,
                  lab: inc.lab,
                  title: inc.title,
                  module: inc.module,
                  weight: inc.weight,
                })),
              }
            );
          }}
        >
          Start again
        </Button>
      </div>

      <ExamStartDialog
        mock={startDialogMock}
        isPending={startMutation.isPending}
        error={startMutation.error}
        onOpenChange={(open) => {
          if (!open) {
            startMutation.reset();
            setStartDialogMock(null);
          }
        }}
        onConfirm={() => {
          if (startDialogMock) startMutation.mutate(startDialogMock.id);
        }}
      />
    </div>
  );
};
