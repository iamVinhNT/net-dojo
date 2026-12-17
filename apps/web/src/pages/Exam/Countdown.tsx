import React, { useEffect, useRef } from 'react';
import { tone } from '@/components/lab/tokens.js';
import { cn } from '@/lib/utils.js';
import { countdownAnnouncement, formatCountdown, timerSeverity } from './format.js';
import { useRemainingSeconds } from './use-exam-session.js';

export interface CountdownProps {
  remainingSeconds: number;
  fetchedAt: number;
  active: boolean;
  isEstimate?: boolean;
  onZero: (zero: boolean) => void;
  onMark: (text: string) => void;
}

/** Ticking exam timer. Owns the 1-second state so the rest of the runner does not re-render every second. */
export const Countdown: React.FC<CountdownProps> = ({
  remainingSeconds,
  fetchedAt,
  active,
  isEstimate = false,
  onZero,
  onMark,
}) => {
  const remaining = useRemainingSeconds(remainingSeconds, fetchedAt, active);
  const zero = active && remaining === 0;
  useEffect(() => onZero(zero), [zero, onZero]);

  const mark = countdownAnnouncement(remaining);
  const lastMark = useRef(mark);
  useEffect(() => {
    if (mark === lastMark.current) return;
    lastMark.current = mark;
    if (mark !== '' && remaining > 0) onMark(mark);
  }, [mark, remaining, onMark]);

  const sev = timerSeverity(remaining);

  return (
    <span
      role="timer"
      aria-label="Time remaining"
      data-testid="exam-countdown"
      className={cn(
        'whitespace-nowrap font-mono text-base font-semibold tabular-nums sm:text-lg',
        sev === 'warning' && tone('warningPageText'),
        sev === 'danger' && tone('dangerPageText')
      )}
    >
      {formatCountdown(remaining)} left
      {/* Small, so the bar stays on one line at 375 px while the connection is lost (AC12). */}
      {isEstimate ? <span className="ml-1 text-xs font-normal">(est.)</span> : null}
    </span>
  );
};
