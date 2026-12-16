import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState } from '@/components/layout/PageState.js';
import { getExamResults } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { ExamHome } from './ExamHome.js';
import { ExamRunner } from './ExamRunner.js';
import { useAnnouncer } from './live-region.js';
import { useExamSession } from './use-exam-session.js';

/**
 * `/exam`: shows the runner while a session is active, and the mock list + past attempts otherwise.
 * All session state comes from `GET /api/exam/session`.
 */
export const ExamPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [startRequested, setStartRequested] = useState(false);
  const [timeZero, setTimeZero] = useState(false);
  const [abandonedNotice, setAbandonedNotice] = useState(false);
  const [focusRunnerHeading, setFocusRunnerHeading] = useState(false);
  const { region: liveRegion, announce } = useAnnouncer();

  const onAbandoned = useCallback(() => setAbandonedNotice(true), []);
  const query = useExamSession(startRequested || timeZero);
  const { data, refetch: refetchQuery } = query;
  const refetch = useCallback(() => void refetchQuery(), [refetchQuery]);

  const session = data?.session ?? null;
  const active = session !== null && session.status === 'active';

  useEffect(() => {
    document.title = active ? `${session.title} · Exam · Net Dojo` : 'Exam · Net Dojo';
  }, [active, session?.title]);

  // Once the API reports setup or active session, stop forced fast-polling flag.
  useEffect(() => {
    if (startRequested && data && (data.starting !== null || active)) {
      setStartRequested(false);
    }
  }, [startRequested, data, active]);

  // When the local countdown reaches 0 while still active, poll immediately to lock & grade on the server.
  useEffect(() => {
    if (timeZero && active) {
      announce('Time is up');
      refetch();
    }
  }, [timeZero, active, announce, refetch]);

  // Announce when setup finishes and the exam becomes active, and focus the runner heading.
  const lastStatus = useRef<string | null>(null);
  const status = session?.status ?? null;
  useEffect(() => {
    if (data && lastStatus.current !== null && lastStatus.current !== 'active' && status === 'active') {
      announce('Exam started. The timer is running.');
      setFocusRunnerHeading(true);
    }
    if (data) lastStatus.current = status ?? 'none';
  }, [data, status, announce]);

  // Transition from active -> locked with result: navigate to the newest result `/exam/results/:n`.
  const wasActive = useRef(false);
  const result = session?.result ?? null;
  useEffect(() => {
    if (wasActive.current && status === 'locked' && result !== null) {
      announce('The result is ready.');
      setTimeZero(false);
      void (async () => {
        await queryClient.invalidateQueries({ queryKey: queryKeys.exam.results() });
        try {
          const res = await queryClient.fetchQuery({
            queryKey: queryKeys.exam.results(),
            queryFn: getExamResults,
          });
          const n = Math.max(1, res.results.length);
          navigate(`/exam/results/${n}`, { replace: true });
        } catch {
          navigate('/exam/results/1', { replace: true });
        }
      })();
    }
    wasActive.current = active;
  }, [active, status, result, announce, queryClient, navigate]);

  const connectionLost = data !== undefined && query.isError;
  useEffect(() => {
    if (connectionLost) announce('Connection to the server lost, retrying.');
  }, [connectionLost, announce]);

  if (query.isPending) {
    return (
      <>
        {liveRegion}
        <div data-testid="exam-page" className="mx-auto max-w-4xl space-y-6 p-4 sm:py-6">
          <PageHeader
            title="Exam"
            description="Timed incident exam: 8 faults live in one sandbox, 60 minutes, pass at 70%."
          />
          <PageState variant="loading" label="Loading exam session" />
        </div>
      </>
    );
  }

  if (data === undefined && query.isError) {
    return (
      <>
        {liveRegion}
        <div data-testid="exam-page" className="mx-auto max-w-4xl space-y-6 p-4 sm:py-6">
          <PageHeader
            title="Exam"
            description="Timed incident exam: 8 faults live in one sandbox, 60 minutes, pass at 70%."
          />
          <PageState
            variant="error"
            title="Could not load the exam session"
            error={query.error}
            onRetry={refetch}
          />
        </div>
      </>
    );
  }

  if (active && session) {
    return (
      <>
        {liveRegion}
        <ExamRunner
          session={session}
          fetchedAt={query.dataUpdatedAt}
          refetch={refetch}
          connectionLost={connectionLost}
          announce={announce}
          onZero={setTimeZero}
          onAbandoned={onAbandoned}
          focusHeadingOnMount={focusRunnerHeading}
        />
      </>
    );
  }

  return (
    <>
      {liveRegion}
      <ExamHome
        data={data ?? { session: null, starting: null }}
        onStartRequested={setStartRequested}
        connectionLost={connectionLost}
        onRetry={refetch}
        abandonedNotice={abandonedNotice}
        onDismissAbandoned={() => setAbandonedNotice(false)}
      />
    </>
  );
};
