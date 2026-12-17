/**
 * Seconds left now: the server's `remainingSeconds` at the time of the response, minus the time
 * that passed since. The server owns the clock; the browser only counts seconds between responses.
 */
export function remainingSecondsAt(remainingSeconds: number, fetchedAtMs: number, nowMs: number): number {
  const elapsed = Math.max(0, nowMs - fetchedAtMs) / 1000;
  return Math.max(0, Math.ceil(remainingSeconds - elapsed));
}

const two = (n: number): string => String(n).padStart(2, '0');

/** `H:MM:SS` from one hour, `MM:SS` below it. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
}

export type TimerSeverity = 'normal' | 'warning' | 'danger';

/** Foreground colour step for the exam timer: warning from 10 minutes left, danger from 2 minutes. */
export function timerSeverity(seconds: number): TimerSeverity {
  if (seconds <= 120) return 'danger';
  if (seconds <= 600) return 'warning';
  return 'normal';
}

/** Text for the page's polite live region: announces only at the 10-minute and 2-minute marks and time up. */
export function countdownAnnouncement(seconds: number): string {
  if (seconds <= 0) return 'Time is up';
  if (seconds <= 120) return 'Less than 2 minutes remaining';
  if (seconds <= 600) return 'Less than 10 minutes remaining';
  return '';
}

/** Whole seconds as `1 h 5 min`, `4 min 12 s` or `45 s`. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return sec > 0 ? `${m} min ${sec} s` : `${m} min`;
  return `${sec} s`;
}

/** A percentage with at most two decimals and no trailing zeros. */
export function formatScore(score: number): string {
  return `${Number(score.toFixed(2))}%`;
}

export function formatAttemptDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** The incident brief (lesson.md) opens with `# <title>`, which the runner already shows as its h1 (AC9). */
export function withoutTitleHeading(brief: string, title: string): string {
  const [first = '', ...rest] = brief.split('\n');
  return first.trim() === `# ${title}`.trim() ? rest.join('\n').replace(/^\s*\n/, '') : brief;
}
