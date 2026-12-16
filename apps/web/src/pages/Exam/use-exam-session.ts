import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getExamSession } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { remainingSecondsAt } from './format.js';

const FAST_MS = 2_000;
/** A running session is re-read periodically so the countdown stays tied to the server. */
const ACTIVE_MS = 10_000;

/**
 * The exam session, always from the server (`GET /api/exam/session`). Polled while a Start sets up
 * incidents and while a session is active. `fast` is true from Start until the API reports setup or active.
 */
export function useExamSession(fast: boolean, enabled = true) {
  return useQuery({
    queryKey: queryKeys.exam.session(),
    queryFn: getExamSession,
    enabled,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (fast || data?.starting?.state === 'running') return FAST_MS;
      if (data?.session?.status === 'active') return ACTIVE_MS;
      return false;
    },
  });
}

/** Seconds left, counted from the last server response; ticks once a second while `active`. */
export function useRemainingSeconds(remainingSeconds: number, fetchedAt: number, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active, fetchedAt]);
  return active ? remainingSecondsAt(remainingSeconds, fetchedAt, now) : 0;
}
