import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';
import type { LabKind, LabSummary } from '@net-dojo/shared';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState } from '@/components/layout/PageState.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.js';
import { tone } from '@/components/lab/tokens.js';
import { getLabs, getProgress } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import { CURRICULUM_MODULES, type PathLabStatus } from '@/pages/Path/path-model.js';

type KindFilter = 'all' | LabKind;
type StatusFilter = 'all' | 'not-started' | 'in-progress' | 'passed';

const STATUS_BADGE: Record<PathLabStatus, { label: string; className: string }> = {
  'not-started': { label: 'Not started', className: tone('badgeNotStarted') },
  'in-progress': { label: 'In progress', className: tone('badgeInProgress') },
  passed: { label: 'Passed', className: tone('badgeCompleted') },
  assisted: { label: 'Completed with help', className: tone('badgeAssisted') },
};

const KIND_LABELS: Record<LabKind, string> = {
  guided: 'Guided',
  drill: 'Drill',
  incident: 'Incident',
};

function resolveStatus(
  lab: LabSummary,
  progressLabs: Record<string, { passedAt?: string; assisted: boolean; attempts: number }>
): PathLabStatus {
  const entry = progressLabs[lab.id];
  if (entry?.passedAt || lab.passed) {
    return entry?.assisted ? 'assisted' : 'passed';
  }
  if ((entry?.attempts ?? 0) > 0) return 'in-progress';
  return 'not-started';
}

export const LabsPage: React.FC = () => {
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const labsQuery = useQuery({
    queryKey: queryKeys.labs.list(),
    queryFn: getLabs,
  });

  const progressQuery = useQuery({
    queryKey: queryKeys.progress.summary(),
    queryFn: getProgress,
  });

  const error = labsQuery.error ?? progressQuery.error;
  const isLoading = !error && (labsQuery.isLoading || progressQuery.isLoading);

  // `/labs#module-N` (the Result page's "Review module N" link) scrolls to that module once the list renders.
  const { hash } = useLocation();
  useEffect(() => {
    if (isLoading || !/^#module-\d+$/.test(hash)) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash, isLoading]);

  const retry = () => {
    void labsQuery.refetch();
    void progressQuery.refetch();
  };

  const grouped = useMemo(() => {
    const labs = labsQuery.data ?? [];
    const progressLabs = progressQuery.data?.labs ?? {};

    return CURRICULUM_MODULES.map((mod) => {
      const modLabs = labs
        .filter((l) => l.module === mod.id)
        .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));

      const filtered = modLabs
        .map((lab, idx) => ({
          lab,
          indexInModule: idx + 1,
          moduleTotal: modLabs.length,
          status: resolveStatus(lab, progressLabs),
        }))
        .filter(({ lab, status }) => {
          if (kindFilter !== 'all' && lab.kind !== kindFilter) return false;
          if (statusFilter === 'not-started' && status !== 'not-started') return false;
          if (statusFilter === 'in-progress' && status !== 'in-progress') return false;
          if (statusFilter === 'passed' && status !== 'passed' && status !== 'assisted') return false;
          return true;
        });

      return { module: mod, items: filtered };
    }).filter((g) => g.items.length > 0);
  }, [labsQuery.data, progressQuery.data, kindFilter, statusFilter]);

  return (
    <div data-testid="labs-page" className="space-y-6 p-4 sm:py-6">
      <PageHeader
        title="Labs"
        description="Hands-on networking labs grouped by module. Open any lab to start the sandbox."
      />

      {isLoading && (
        <PageState variant="loading" label="Loading labs">
          <Skeleton className="h-12 w-full rounded-lg motion-reduce:animate-none" />
          <Skeleton className="h-32 w-full rounded-lg motion-reduce:animate-none" />
        </PageState>
      )}

      {Boolean(error) && (
        <PageState variant="error" title="Could not load labs" error={error} onRetry={retry} />
      )}

      {!isLoading && !error && labsQuery.data && labsQuery.data.length === 0 && (
        <PageState
          variant="empty"
          icon={<FlaskConical className="size-5" aria-hidden="true" />}
          title="No labs available yet"
          message="No labs were returned by the API. Run `npm run labs:validate` or check the API log, then retry."
          action={
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              Retry
            </Button>
          }
        />
      )}

      {!isLoading && !error && labsQuery.data && labsQuery.data.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-4" data-testid="labs-filters">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">Kind</span>
              <ToggleGroup
                type="single"
                value={kindFilter}
                onValueChange={(v) => {
                  if (v) setKindFilter(v as KindFilter);
                }}
                aria-label="Filter by lab kind"
              >
                {(['all', 'guided', 'drill', 'incident'] as const).map((k) => (
                  <ToggleGroupItem key={k} value={k} variant="outline" size="sm" className="min-h-11 text-xs lg:min-h-0 lg:h-8">
                    {k === 'all' ? 'All' : KIND_LABELS[k]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">Status</span>
              <ToggleGroup
                type="single"
                value={statusFilter}
                onValueChange={(v) => {
                  if (v) setStatusFilter(v as StatusFilter);
                }}
                aria-label="Filter by lab status"
              >
                <ToggleGroupItem value="all" variant="outline" size="sm" className="min-h-11 text-xs lg:min-h-0 lg:h-8">
                  All
                </ToggleGroupItem>
                <ToggleGroupItem value="not-started" variant="outline" size="sm" className="min-h-11 text-xs lg:min-h-0 lg:h-8">
                  Not started
                </ToggleGroupItem>
                <ToggleGroupItem value="in-progress" variant="outline" size="sm" className="min-h-11 text-xs lg:min-h-0 lg:h-8">
                  In progress
                </ToggleGroupItem>
                <ToggleGroupItem value="passed" variant="outline" size="sm" className="min-h-11 text-xs lg:min-h-0 lg:h-8">
                  Passed
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>

          {grouped.length === 0 ? (
            <PageState
              variant="empty"
              message="No labs match the selected filters."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setKindFilter('all');
                    setStatusFilter('all');
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <div className="space-y-6">
              {grouped.map(({ module: mod, items }) => (
                <section
                  key={mod.id}
                  id={`module-${mod.id}`}
                  aria-labelledby={`module-heading-${mod.id}`}
                  className="scroll-mt-4 space-y-3"
                >
                  <h2 id={`module-heading-${mod.id}`} className="text-base font-semibold text-foreground">
                    Module {mod.id} · {mod.title}
                  </h2>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map(({ lab, indexInModule, moduleTotal, status }) => {
                      const badge = STATUS_BADGE[status];
                      return (
                        <NavLink
                          key={lab.id}
                          to={`/labs/${lab.id}`}
                          data-testid={`lab-card-${lab.id}`}
                          className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        >
                          <Card className="h-full rounded-lg shadow-none transition-colors hover:bg-muted/30">
                            <CardHeader className="space-y-1.5 pb-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                  Lab {indexInModule} of {moduleTotal} · Level {lab.level} · {KIND_LABELS[lab.kind]} · {lab.minutes} min
                                </span>
                              </div>
                              <CardTitle className="text-base font-semibold text-foreground">
                                {lab.title}
                              </CardTitle>
                            </CardHeader>
                            <CardContent className="flex items-center justify-between gap-2 pt-0">
                              <span className="font-mono text-xs text-muted-foreground">{lab.id}</span>
                              {status !== 'not-started' && (
                                <Badge
                                  variant="secondary"
                                  className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', badge.className)}
                                >
                                  {badge.label}
                                </Badge>
                              )}
                            </CardContent>
                          </Card>
                        </NavLink>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
