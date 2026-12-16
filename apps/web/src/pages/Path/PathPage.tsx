import React, { useMemo, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ChevronRight, FlaskConical } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState } from '@/components/layout/PageState.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.js';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible.js';
import { Progress } from '@/components/ui/progress.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { tone } from '@/components/lab/tokens.js';
import { getLabs, getProgress } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import {
  buildPathModules,
  pickNextLab,
  type ModuleStatus,
  type PathLabStatus,
  type PathModule,
} from './path-model.js';

const MODULE_STATUS_LABELS: Record<Exclude<ModuleStatus, 'empty'>, { label: string; className: string }> = {
  'not-started': { label: 'Not started', className: tone('badgeNotStarted') },
  'in-progress': { label: 'In progress', className: tone('badgeInProgress') },
  done: { label: 'Done', className: tone('badgeCompleted') },
};

const LAB_STATUS_LABELS: Record<PathLabStatus, { label: string; className: string }> = {
  'not-started': { label: 'Not started', className: tone('badgeNotStarted') },
  'in-progress': { label: 'In progress', className: tone('badgeInProgress') },
  passed: { label: 'Passed', className: tone('badgeCompleted') },
  assisted: { label: 'Completed with help', className: tone('badgeAssisted') },
};

const ModuleRow: React.FC<{ mod: PathModule; defaultOpen: boolean }> = ({ mod, defaultOpen }) => {
  const [open, setOpen] = useState(defaultOpen);
  const [prevDefaultOpen, setPrevDefaultOpen] = useState(defaultOpen);
  if (prevDefaultOpen !== defaultOpen) {
    setPrevDefaultOpen(defaultOpen);
    setOpen(defaultOpen);
  }

  const numberLabel = String(mod.id).padStart(2, '0');

  if (mod.status === 'empty') {
    return (
      <div
        data-testid={`path-module-${mod.id}`}
        className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:gap-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="font-mono text-xs text-muted-foreground tabular-nums">{numberLabel}</span>
          <span className="truncate text-base font-semibold text-foreground">{mod.title}</span>
        </div>
        <span className="text-xs text-muted-foreground" data-testid={`path-module-${mod.id}-count`}>
          Labs coming in a later release
        </span>
      </div>
    );
  }

  const percent = mod.total === 0 ? 0 : (mod.passed / mod.total) * 100;
  const statusInfo = MODULE_STATUS_LABELS[mod.status];

  return (
    <Collapsible
      data-testid={`path-module-${mod.id}`}
      open={open}
      onOpenChange={setOpen}
      className="group overflow-hidden rounded-lg border border-border bg-card"
    >
      <h3 className="m-0">
        <CollapsibleTrigger className="flex w-full cursor-pointer flex-col gap-2 p-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:flex-row sm:items-center sm:gap-4">
          <span className="flex min-w-0 flex-1 items-center gap-2.5">
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            />
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{numberLabel}</span>
            <span className="truncate text-base font-semibold text-foreground">{mod.title}</span>
          </span>
          <span className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-muted-foreground tabular-nums" data-testid={`path-module-${mod.id}-count`}>
              {mod.passed} of {mod.total} {mod.total === 1 ? 'lab' : 'labs'} passed
            </span>
            <Progress
              value={percent}
              aria-hidden="true"
              className="h-1.5 w-28 bg-muted [&_[data-slot=progress-indicator]]:bg-success motion-reduce:[&_[data-slot=progress-indicator]]:transition-none"
            />
            <Badge
              variant="secondary"
              className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', statusInfo.className)}
            >
              {statusInfo.label}
            </Badge>
          </span>
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent>
        <ol className="divide-y divide-border border-t border-border">
          {mod.labs.map(({ lab, status }) => {
            const labBadge = LAB_STATUS_LABELS[status];
            return (
              <li key={lab.id}>
                <NavLink
                  to={`/labs/${lab.id}`}
                  data-testid={`path-lab-${lab.id}`}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    {lab.order !== undefined && (
                      <span aria-hidden="true" className="w-5 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                        {lab.order}
                      </span>
                    )}
                    <span className="truncate font-medium text-foreground">{lab.title}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-mono tabular-nums">{lab.minutes} min</span>
                    <Badge
                      variant="secondary"
                      className={cn('rounded-full px-2 py-0.5 text-xs font-medium', labBadge.className)}
                    >
                      {labBadge.label}
                    </Badge>
                  </span>
                </NavLink>
              </li>
            );
          })}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
};

export const PathPage: React.FC = () => {
  const labsQuery = useQuery({
    queryKey: queryKeys.labs.list(),
    queryFn: getLabs,
  });

  const progressQuery = useQuery({
    queryKey: queryKeys.progress.summary(),
    queryFn: getProgress,
  });

  const labs = labsQuery.data;
  const progress = progressQuery.data;

  const modules = useMemo(
    () => (labs && progress ? buildPathModules(labs, progress.labs) : []),
    [labs, progress]
  );

  const nextLab = useMemo(() => pickNextLab(modules), [modules]);
  const firstUnfinishedModuleId = useMemo(
    () => modules.find((m) => m.total > 0 && m.status !== 'done')?.id,
    [modules]
  );

  const error = labsQuery.error ?? progressQuery.error;
  const isLoading = !error && (labsQuery.isLoading || progressQuery.isLoading);

  const retry = () => {
    void labsQuery.refetch();
    void progressQuery.refetch();
  };

  return (
    <div data-testid="path-page" className="space-y-6 p-4 sm:py-6">
      <PageHeader
        title="Learning Path"
        description="All 13 networking modules in learning order, your progress per module, and the next lab."
      />

      {isLoading && (
        <PageState variant="loading" label="Loading learning path">
          <Skeleton className="h-32 w-full rounded-lg motion-reduce:animate-none" />
          <Skeleton className="h-16 w-full rounded-lg motion-reduce:animate-none" />
          <Skeleton className="h-16 w-full rounded-lg motion-reduce:animate-none" />
        </PageState>
      )}

      {error && (
        <PageState
          variant="error"
          title="Could not load your learning path"
          error={error}
          onRetry={retry}
        />
      )}

      {!isLoading && !error && labs && progress && (
        <>
          <section aria-labelledby="next-lab-heading" data-testid="next-lab-section">
            {labs.length === 0 ? (
              <PageState
                variant="empty"
                icon={<FlaskConical className="size-5" aria-hidden="true" />}
                title="No labs available yet"
                message="No labs were returned by the API. Labs ship with the app; run `npm run labs:validate` or check the API log, then retry."
                action={
                  <Button type="button" variant="outline" size="sm" onClick={retry}>
                    Retry
                  </Button>
                }
              />
            ) : nextLab ? (
              <Card className="rounded-lg shadow-none" data-testid="next-lab-card">
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-muted-foreground">
                      Module {nextLab.moduleId} · {nextLab.moduleTitle}
                    </span>
                    <Badge
                      variant="secondary"
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-xs font-medium',
                        LAB_STATUS_LABELS[nextLab.status].className
                      )}
                    >
                      {LAB_STATUS_LABELS[nextLab.status].label}
                    </Badge>
                  </div>
                  <CardTitle id="next-lab-heading" className="text-base font-semibold">
                    Next lab: {nextLab.lab.title}
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-muted-foreground font-mono">
                    {nextLab.lab.kind[0]!.toUpperCase() + nextLab.lab.kind.slice(1)} · Level {nextLab.lab.level} · {nextLab.lab.minutes} min
                  </p>
                  <Button asChild size="sm" data-testid="open-next-lab-button" className="gap-1.5 self-start sm:self-auto">
                    <NavLink to={`/labs/${nextLab.lab.id}`}>
                      Open lab
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </NavLink>
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card className="rounded-lg shadow-none" data-testid="all-labs-passed-card">
                <CardContent className="flex items-center gap-3 p-4">
                  <CheckCircle2 className={cn('size-5 shrink-0', tone('statusSuccessIcon'))} aria-hidden="true" />
                  <div>
                    <h2 id="next-lab-heading" className="text-base font-semibold text-foreground">
                      All available labs passed
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      You have completed every lab currently in the catalog.
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}
          </section>

          <section aria-labelledby="modules-heading" className="space-y-3">
            <h2 id="modules-heading" className="text-base font-semibold text-foreground">
              Modules
            </h2>
            <div className="space-y-2.5">
              {modules.map((mod) => (
                <ModuleRow key={mod.id} mod={mod} defaultOpen={mod.id === firstUnfinishedModuleId} />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
};
