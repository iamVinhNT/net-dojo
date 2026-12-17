import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, Check, CheckCircle2, Loader2, RotateCw, X, XCircle } from 'lucide-react';
import type { JobEvent } from '@net-dojo/shared';
import { Button } from '@/components/ui/button.js';
import { IconButton } from '@/components/ui/icon-button.js';
import { tone } from '@/components/lab/tokens.js';
import { cn } from '@/lib/utils.js';

export interface JobProgressPanelProps {
  jobId: string;
  label: string;
  startedAt: number;
  events: JobEvent[];
  currentStatus: string;
  isComplete: boolean;
  isError: boolean;
  isDisconnected?: boolean;
  errorMessage?: string;
  onDismiss?: () => void;
  onRetry?: () => void;
  onReconnect?: () => void;
}

function formatElapsed(sec: number): string {
  const mins = Math.floor(sec / 60);
  const s = sec % 60;
  return `${mins.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const JobProgressPanel: React.FC<JobProgressPanelProps> = ({
  jobId,
  label,
  startedAt,
  events,
  currentStatus,
  isComplete,
  isError,
  isDisconnected = false,
  errorMessage,
  onDismiss,
  onRetry,
  onReconnect,
}) => {
  const [elapsedSeconds, setElapsedSeconds] = useState(
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isUserScrolledUp, setIsUserScrolledUp] = useState(false);

  useEffect(() => {
    if (isComplete || isError || isDisconnected) return;
    const timer = setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [startedAt, isComplete, isError, isDisconnected]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || isUserScrolledUp) return;
    el.scrollTop = el.scrollHeight;
  }, [events, isUserScrolledUp]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setIsUserScrolledUp(!atBottom);
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setIsUserScrolledUp(false);
  };

  const lineEvents = events.filter((e) => e.kind === 'line');

  return (
    <div
      data-testid="cluster-progress-panel"
      className="overflow-hidden rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/50 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {!isComplete && !isError && !isDisconnected && (
            <Loader2 className="size-4 shrink-0 animate-spin text-link motion-reduce:animate-none" aria-hidden="true" />
          )}
          {isDisconnected && !isError && !isComplete && (
            <AlertTriangle className={cn('size-4 shrink-0', tone('warningPanelIcon'))} aria-hidden="true" />
          )}
          {isComplete && !isError && (
            <CheckCircle2 className={cn('size-4 shrink-0', tone('statusSuccessIcon'))} aria-hidden="true" />
          )}
          {isError && (
            <XCircle className={cn('size-4 shrink-0', tone('statusDangerIcon'))} aria-hidden="true" />
          )}

          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
              <span>{label}</span>
              <span className="font-mono text-xs font-normal text-muted-foreground">({jobId})</span>
            </h3>
            <p aria-live="polite" data-testid="job-status-text" className="truncate text-xs text-muted-foreground">
              {currentStatus || (isComplete ? 'Operation finished' : 'In progress...')}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="rounded bg-muted px-2 py-1 font-mono text-xs tabular-nums text-muted-foreground">
            {formatElapsed(elapsedSeconds)}
          </div>
          {(isComplete || isError || isDisconnected) && onDismiss && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onDismiss}
              className="size-8 p-0"
              aria-label="Dismiss progress panel"
              data-testid="dismiss-progress-button"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <div className="relative">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          data-testid="job-events-stream"
          tabIndex={0}
          role="log"
          aria-label="Job event log output"
          className="h-48 space-y-1 overflow-y-auto bg-console p-3 font-mono text-xs text-console-foreground focus-visible:-outline-offset-2"
        >
          {lineEvents.length === 0 ? (
            <div className="italic text-console-muted">Waiting for log output...</div>
          ) : (
            lineEvents.map((ev) => (
              <div key={ev.seq} className="leading-relaxed whitespace-pre-wrap break-all">
                <span className="mr-2 select-none font-mono text-xs text-console-muted">
                  {ev.seq.toString().padStart(3, '0')}
                </span>
                <span>{ev.text}</span>
              </div>
            ))
          )}
        </div>

        {isUserScrolledUp && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={scrollToBottom}
            className="absolute right-2 bottom-2 h-auto gap-1 rounded-full border border-console-border bg-console-surface px-2.5 py-1 text-xs font-medium text-console-foreground shadow-md hover:bg-console-surface/90"
          >
            <ArrowDown className="size-3" aria-hidden="true" />
            <span>Scroll to bottom</span>
          </Button>
        )}
      </div>

      {isComplete && !isError && (
        <div
          data-testid="job-success-banner"
          role="status"
          className={cn(
            'flex items-center justify-between border-t border-success/30 px-4 py-2.5 text-xs',
            tone('successPanel')
          )}
        >
          <span className="font-medium">Cluster created successfully.</span>
          {onDismiss && (
            <IconButton type="button" variant="outline" size="icon-xs" label="Done" onClick={onDismiss}>
              <Check aria-hidden="true" />
            </IconButton>
          )}
        </div>
      )}

      {isDisconnected && !isError && !isComplete && (
        <div
          data-testid="job-disconnected-banner"
          role="status"
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 border-t border-warning/40 px-4 py-2.5 text-xs',
            tone('warningPanel')
          )}
        >
          <span>Connection to the job stream was lost. Click Reconnect to resume.</span>
          {onReconnect && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onReconnect}
              className="shrink-0 gap-1.5"
              data-testid="reconnect-job-button"
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              Reconnect
            </Button>
          )}
        </div>
      )}

      {isError && (
        <div
          data-testid="job-failed-banner"
          role="alert"
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 border-t border-danger/30 px-4 py-2.5 text-xs',
            tone('dangerCardPanel')
          )}
        >
          <div className="min-w-0 flex-1">
            <span className="font-semibold">Operation failed: </span>
            <span className="break-words">{errorMessage || 'An error occurred during execution.'}</span>{' '}
            <span className="text-muted-foreground">
              Check Docker and Environment checks, then retry.
            </span>
          </div>
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="shrink-0 gap-1.5"
              data-testid="retry-job-button"
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
