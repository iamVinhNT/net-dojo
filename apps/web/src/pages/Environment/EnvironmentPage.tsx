import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink } from 'react-router-dom';
import { Server, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ExamGatedControl } from '@/components/lab/ExamGatedControl.js';
import { PageHeader } from '@/components/layout/PageHeader.js';
import { PageState } from '@/components/layout/PageState.js';
import { ConfirmDialog } from '@/components/layout/ConfirmDialog.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { tone } from '@/components/lab/tokens.js';
import { deleteEnv, getEnv, getPreflight } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import type { EnvState } from '@net-dojo/shared';
import { useExamSession } from '@/pages/Exam/use-exam-session.js';
import { EnvironmentChecksPanel } from './EnvironmentChecksPanel.js';

function formatStartedAt(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

const SandboxStatusBadge: React.FC<{ state: EnvState['state'] }> = ({ state }) => {
  if (state === 'running') {
    return (
      <Badge variant="secondary" className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', tone('badgeCompleted'))}>
        Running
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', tone('badgeNotStarted'))}>
      {state === 'stopped' ? 'Stopped' : 'Not created'}
    </Badge>
  );
};

export const EnvironmentPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const preflightQuery = useQuery({
    queryKey: queryKeys.preflight.status(),
    queryFn: getPreflight,
    staleTime: 60_000,
  });

  const envQuery = useQuery({
    queryKey: queryKeys.env.status(),
    queryFn: getEnv,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const examQuery = useExamSession(false);
  const examRunning =
    examQuery.data?.starting?.state === 'running' || examQuery.data?.session?.status === 'active';

  const deleteMutation = useMutation({
    mutationFn: () => deleteEnv('sandbox'),
    onSuccess: async () => {
      setConfirmOpen(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.env.status() });
      toast.success('Sandbox deleted.');
    },
  });

  const sandbox = envQuery.data?.sandbox;

  return (
    <div data-testid="environment-page" className="space-y-6 p-4 sm:py-6">
      <PageHeader
        title="Environment"
        description="Host readiness checks and the network sandbox container."
      />

      <EnvironmentChecksPanel
        data={preflightQuery.data}
        isLoading={preflightQuery.isLoading}
        isFetching={preflightQuery.isFetching}
        error={preflightQuery.error}
        onRetry={() => void preflightQuery.refetch()}
      />

      <section aria-labelledby="sandbox-section-heading" className="space-y-3" data-testid="sandbox-section">
        <h2 id="sandbox-section-heading" className="text-base font-semibold text-foreground">
          Network sandbox
        </h2>

        {envQuery.isLoading && (
          <PageState variant="loading" label="Loading sandbox status">
            <Skeleton className="h-44 w-full rounded-lg motion-reduce:animate-none" />
          </PageState>
        )}

        {!envQuery.isLoading && envQuery.isError && (
          <PageState
            variant="error"
            title="Could not load sandbox status"
            error={envQuery.error}
            onRetry={() => void envQuery.refetch()}
          />
        )}

        {!envQuery.isLoading && !envQuery.isError && sandbox?.state === 'absent' && (
          <PageState
            variant="empty"
            icon={<Server className="size-5" aria-hidden="true" />}
            title="Sandbox not created"
            message="The sandbox is not created yet. Start a lab to create the network sandbox."
            action={
              <Button asChild size="sm">
                <NavLink to="/labs">Go to Labs</NavLink>
              </Button>
            }
          />
        )}

        {!envQuery.isLoading && !envQuery.isError && sandbox && sandbox.state !== 'absent' && (
          <Card data-testid="sandbox-card" className="rounded-lg shadow-none">
            <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
              <div className="flex items-center gap-2.5">
                <Server className="size-4 text-muted-foreground" aria-hidden="true" />
                <CardTitle className="text-base font-semibold">Network Sandbox</CardTitle>
              </div>
              <SandboxStatusBadge state={sandbox.state} />
            </CardHeader>

            <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-muted-foreground">Container</p>
                <p className="font-mono text-xs text-foreground">net-dojo-sandbox</p>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-muted-foreground">Network</p>
                <p className="font-mono text-xs text-foreground">net-dojo-net</p>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-muted-foreground">Image</p>
                <p className="font-mono text-xs text-foreground [overflow-wrap:anywhere]">
                  {sandbox.imageTag ?? '—'}
                </p>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-muted-foreground">Started</p>
                <p className="font-mono text-xs text-foreground">{formatStartedAt(sandbox.startedAt)}</p>
              </div>
            </CardContent>

            <CardFooter className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <ExamGatedControl gated={examRunning}>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={examRunning}
                  data-testid="delete-sandbox-button"
                  onClick={() => {
                    deleteMutation.reset();
                    setConfirmOpen(true);
                  }}
                  className="gap-1.5"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  Delete sandbox
                </Button>
              </ExamGatedControl>
            </CardFooter>
          </Card>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open) deleteMutation.reset();
          setConfirmOpen(open);
        }}
        title="Delete the sandbox?"
        description="This permanently removes the running sandbox container and its virtual network."
        removed={[
          <>Container <code className="font-mono text-foreground">net-dojo-sandbox</code></>,
          <>Network <code className="font-mono text-foreground">net-dojo-net</code></>,
          <>All active lab nodes and files under <code className="font-mono text-foreground">/srv/lab</code></>,
        ]}
        kept={['Lab progress, hints, and attempt history']}
        confirmLabel="Delete sandbox"
        pendingLabel="Deleting sandbox..."
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => deleteMutation.mutate()}
        testId="delete-sandbox-dialog"
      />
    </div>
  );
};
