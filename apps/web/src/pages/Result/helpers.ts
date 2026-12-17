import type { ExamResult } from '@net-dojo/shared';

/**
 * `GET /api/exam/results` returns graded sessions newest-first.
 * `/exam/results/:n` counts from the first attempt (`n = 1` is the oldest), so links stay stable.
 */
export function attemptNumber(totalCount: number, newestFirstIndex: number): number {
  return totalCount - newestFirstIndex;
}

export function resultByAttemptNumber(results: readonly ExamResult[], n: number): ExamResult | undefined {
  if (!Number.isInteger(n) || n < 1 || n > results.length) return undefined;
  return results[results.length - n];
}

export function resultElapsedSeconds(result: Pick<ExamResult, 'startedAt' | 'finishedAt'>): number {
  const start = Date.parse(result.startedAt);
  const end = Date.parse(result.finishedAt);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, Math.round((end - start) / 1000));
}

/** Badge text for one incident row: guard checks earn nothing, so an untouched incident reads "Not fixed". */
export function incidentVerdict(inc: Pick<ExamResult['incidents'][number], 'passed' | 'score'>): 'Passed' | 'Partial' | 'Not fixed' {
  if (inc.passed) return 'Passed';
  return inc.score > 0 ? 'Partial' : 'Not fixed';
}
