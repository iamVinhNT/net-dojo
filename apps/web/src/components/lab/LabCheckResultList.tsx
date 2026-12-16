import React from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { CheckResult } from '@net-dojo/shared';
import { tone } from './tokens.js';
import { cn } from '@/lib/utils.js';

export interface LabCheckResultListProps {
  checks: ReadonlyArray<{ id: string; description: string; weight: number }>;
  results: readonly CheckResult[];
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
  progressSaveWarning?: boolean;
  /** Optional suffix to keep heading id and testids unique when multiple lists render on one page. */
  idSuffix?: string;
  headingLabel?: string;
}

export function formatCheckSummary(
  checksCount: number,
  results: readonly CheckResult[]
): string {
  const errCount = results.filter((r) => r.error).length;
  const passedCount = results.filter((r) => r.passed && !r.error).length;
  if (errCount > 0) {
    return `${errCount} ${errCount === 1 ? 'check' : 'checks'} could not run`;
  }
  if (checksCount > 0 && passedCount === checksCount) {
    return 'All checks passed';
  }
  return `${passedCount} of ${checksCount} checks passed`;
}

export const LabCheckResultList: React.FC<LabCheckResultListProps> = ({
  checks,
  results,
  headingRef,
  progressSaveWarning = false,
  idSuffix,
  headingLabel,
}) => {
  const byId = new Map(results.map((r) => [r.id, r]));
  const passedCount = results.filter((r) => r.passed && !r.error).length;
  const headingId = idSuffix ? `check-results-heading-${idSuffix}` : 'check-results-heading';
  const sectionTestId = idSuffix ? `lab-check-results-${idSuffix}` : 'lab-check-results';
  const summaryTestId = idSuffix ? `check-results-summary-${idSuffix}` : 'check-results-summary';

  return (
    <section aria-labelledby={headingId} className="space-y-2.5" data-testid={sectionTestId}>
      <div className="flex items-center justify-between gap-2">
        <h2
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="scroll-mt-24 text-base font-semibold text-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        >
          {headingLabel ?? 'Check results'}
        </h2>
        <span data-testid={summaryTestId} className="text-xs font-medium text-muted-foreground tabular-nums">
          {passedCount} of {checks.length} checks passed
        </span>
      </div>

      {progressSaveWarning && (
        <div
          role="status"
          data-testid="lab-progress-save-warning"
          className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
        >
          <AlertTriangle className={cn('mt-0.5 size-4 shrink-0', tone('statusWarningIcon'))} aria-hidden="true" />
          <p className="leading-relaxed">
            Checks ran, but your progress could not be saved.
          </p>
        </div>
      )}

      <ol className="space-y-2">
        {checks.map((check) => {
          const result = byId.get(check.id);
          if (!result) return null;

          const isInfraError = Boolean(result.error);
          const isPassed = result.passed && !isInfraError;

          return (
            <li
              key={check.id}
              data-testid={`check-result-${check.id}`}
              className={cn(
                'rounded-md border p-3 text-sm',
                isInfraError
                  ? 'border-warning/40 bg-warning/10'
                  : isPassed
                    ? 'border-success/40 bg-success/10'
                    : 'border-danger/40 bg-danger/10'
              )}
            >
              <div className="flex items-start gap-2.5">
                {isInfraError ? (
                  <AlertTriangle className={cn('mt-0.5 size-4 shrink-0', tone('statusWarningIcon'))} aria-hidden="true" />
                ) : isPassed ? (
                  <CheckCircle2 className={cn('mt-0.5 size-4 shrink-0', tone('statusSuccessIcon'))} aria-hidden="true" />
                ) : (
                  <XCircle className={cn('mt-0.5 size-4 shrink-0', tone('statusDangerIcon'))} aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium text-foreground">{check.description}</p>
                  {isInfraError ? (
                    <p className={cn('text-xs', tone('statusWarningText'))}>
                      Could not run this check: the sandbox is not answering.
                      {result.message ? ` (${result.message})` : ''}
                    </p>
                  ) : !isPassed && result.message ? (
                    <p className={cn('text-xs [overflow-wrap:anywhere]', tone('statusDangerText'))}>
                      {result.message}
                    </p>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
};
