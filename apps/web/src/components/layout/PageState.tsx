import React, { useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { tone } from '@/components/lab/tokens.js';
import { describeApiError } from '@/lib/errors.js';
import { cn } from '@/lib/utils.js';

export interface PageStateLoadingProps {
  variant: 'loading';
  label: string;
  children?: React.ReactNode;
  className?: string;
}

export interface PageStateEmptyProps {
  variant: 'empty';
  icon?: React.ReactNode;
  title?: string;
  headingLevel?: 'h2' | 'h3';
  message: string;
  action?: React.ReactNode;
  className?: string;
}

export interface PageStateErrorProps {
  variant: 'error';
  title: string;
  headingLevel?: 'h2' | 'h3';
  error: unknown;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export type PageStateProps = PageStateLoadingProps | PageStateEmptyProps | PageStateErrorProps;

export function renderInlineCode(text: string): React.ReactNode {
  return text.split(/`([^`]+)`/).map((part, idx) =>
    idx % 2 === 1 ? (
      <code key={idx} className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
        {part}
      </code>
    ) : (
      part
    )
  );
}

export const PageState: React.FC<PageStateProps> = (props) => {
  const [showDetail, setShowDetail] = useState(false);

  if (props.variant === 'loading') {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={props.label}
        data-testid="page-state-loading"
        className={cn('space-y-4', props.className)}
      >
        <span className="sr-only">{props.label}</span>
        {props.children ?? (
          <>
            <Skeleton className="h-24 w-full rounded-lg motion-reduce:animate-none" />
            <Skeleton className="h-40 w-full rounded-lg motion-reduce:animate-none" />
          </>
        )}
      </div>
    );
  }

  if (props.variant === 'empty') {
    const Heading = props.headingLevel ?? 'h2';
    return (
      <div
        data-testid="page-state-empty"
        className={cn(
          'flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-card p-6 text-center',
          props.className
        )}
      >
        {props.icon && (
          <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            {props.icon}
          </div>
        )}
        <div className="max-w-md space-y-1">
          {props.title && <Heading className="text-base font-semibold text-foreground">{props.title}</Heading>}
          <p className="text-sm text-muted-foreground">{renderInlineCode(props.message)}</p>
        </div>
        {props.action && <div className="pt-1">{props.action}</div>}
      </div>
    );
  }

  const info = describeApiError(props.error);
  const Heading = props.headingLevel ?? 'h2';

  return (
    <div
      role="alert"
      data-testid="page-state-error"
      className={cn('rounded-lg border border-danger/40 bg-card p-4 text-card-foreground', props.className)}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className={cn('mt-0.5 size-5 shrink-0', tone('statusDangerIcon'))} aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2">
          <Heading className={cn('text-base font-semibold', tone('dangerText'))}>{props.title}</Heading>
          <p className="text-sm text-foreground">{renderInlineCode(info.cause)}</p>
          <p className="text-sm text-muted-foreground">{renderInlineCode(info.nextStep)}</p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {props.onRetry && (
              <Button type="button" variant="outline" size="sm" onClick={props.onRetry} className="gap-1.5">
                <RotateCw className="size-3.5" aria-hidden="true" />
                {props.retryLabel ?? 'Retry'}
              </Button>
            )}
            <button
              type="button"
              onClick={() => setShowDetail((v) => !v)}
              aria-expanded={showDetail}
              className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {showDetail ? (
                <ChevronDown className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5" aria-hidden="true" />
              )}
              Show technical detail
            </button>
          </div>

          {showDetail && (
            <div className="mt-2 rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
              code: {info.code} · status: {info.status || 'network'}
              {info.detail ? ` · ${info.detail}` : ''}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
