import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, RotateCw, XCircle } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible.js';
import { IconButton } from '@/components/ui/icon-button.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { PageState } from '@/components/layout/PageState.js';
import { tone } from '@/components/lab/tokens.js';
import type { PreflightCheck, PreflightReport } from '@/lib/api.js';
import { cn } from '@/lib/utils.js';

const CHECK_TITLES: Record<PreflightCheck['code'], string> = {
  DOCKER_HOST_NOT_LOCAL: 'Docker host',
  DOCKER_UNAVAILABLE: 'Docker daemon',
  DOCKER_PERMISSION: 'Docker permissions',
  CGROUP_V1: 'cgroup v2',
  CGROUP_UNKNOWN: 'cgroup version',
  DISK_LOW: 'Free disk space',
  MEMORY_LOW: 'Available memory',
  SELINUX_ENFORCING: 'Security module',
};

function classifyCheck(check: PreflightCheck): 'pass' | 'warning' | 'error' {
  if (!check.ok && check.severity === 'error') return 'error';
  if (check.severity === 'warning') return 'warning';
  return 'pass';
}

const CheckRow: React.FC<{ check: PreflightCheck }> = ({ check }) => {
  const kind = classifyCheck(check);
  const title = CHECK_TITLES[check.code];
  return (
    <div
      data-testid={`preflight-check-${check.code}`}
      className="flex items-start justify-between gap-3 rounded-md border border-border bg-card p-3"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        {kind === 'pass' ? (
          <CheckCircle2 className={cn('mt-0.5 size-4 shrink-0', tone('statusSuccessIcon'))} aria-hidden="true" />
        ) : kind === 'error' ? (
          <XCircle className={cn('mt-0.5 size-4 shrink-0', tone('statusDangerIcon'))} aria-hidden="true" />
        ) : (
          <AlertTriangle className={cn('mt-0.5 size-4 shrink-0', tone('statusWarningIcon'))} aria-hidden="true" />
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <span className="font-semibold text-foreground">{title}</span>
            <code className="font-mono text-xs text-muted-foreground">{check.code}</code>
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{check.message}</p>
        </div>
      </div>
      <span
        className={cn(
          'shrink-0 text-xs font-medium',
          kind === 'pass'
            ? tone('statusSuccessText')
            : kind === 'error'
              ? tone('statusDangerText')
              : tone('statusWarningText')
        )}
      >
        {kind === 'pass' ? 'Pass' : kind === 'error' ? 'Fail' : 'Warning'}
      </span>
    </div>
  );
};

export interface EnvironmentChecksPanelProps {
  data?: PreflightReport;
  isLoading: boolean;
  isFetching: boolean;
  error: unknown;
  onRetry: () => void;
}

export const EnvironmentChecksPanel: React.FC<EnvironmentChecksPanelProps> = ({
  data,
  isLoading,
  isFetching,
  error,
  onRetry,
}) => {
  const [passesOpen, setPassesOpen] = useState(false);

  return (
    <section aria-labelledby="env-checks-heading" className="space-y-3" data-testid="environment-checks-panel">
      <div className="flex items-center justify-between gap-2">
        <h2 id="env-checks-heading" className="text-base font-semibold text-foreground">
          Environment checks
        </h2>
        <IconButton
          variant="ghost"
          label="Re-run environment checks"
          disabled={isFetching}
          onClick={onRetry}
        >
          <RotateCw className={cn('size-4', isFetching && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
        </IconButton>
      </div>

      {isLoading && (
        <PageState variant="loading" label="Running environment checks">
          <Skeleton className="h-14 w-full rounded-lg motion-reduce:animate-none" />
          <Skeleton className="h-14 w-full rounded-lg motion-reduce:animate-none" />
        </PageState>
      )}

      {!isLoading && Boolean(error) && (
        <PageState variant="error" title="Could not run environment checks" error={error} onRetry={onRetry} />
      )}

      {!isLoading && !error && data && data.checks.length === 0 && (
        <PageState variant="empty" message="No environment checks were returned." />
      )}

      {!isLoading && !error && data && data.checks.length > 0 && (() => {
        const attention = data.checks.filter((c) => classifyCheck(c) !== 'pass');
        const passed = data.checks.filter((c) => classifyCheck(c) === 'pass');

        return (
          <div className="space-y-2">
            {attention.map((check) => (
              <CheckRow key={check.code} check={check} />
            ))}

            {passed.length > 0 && (
              <Collapsible
                open={passesOpen}
                onOpenChange={setPassesOpen}
                className="overflow-hidden rounded-lg border border-border bg-card"
              >
                <CollapsibleTrigger className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className={cn('size-4 shrink-0', tone('statusSuccessIcon'))} aria-hidden="true" />
                    <span>
                      {passed.length === data.checks.length
                        ? passed.length === 1
                          ? '1 check passed'
                          : `All ${passed.length} checks passed`
                        : `${passed.length} ${passed.length === 1 ? 'check' : 'checks'} passed`}
                    </span>
                  </span>
                  {passesOpen ? (
                    <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  )}
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-2 border-t border-border p-3">
                  {passed.map((check) => (
                    <CheckRow key={check.code} check={check} />
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        );
      })()}
    </section>
  );
};
