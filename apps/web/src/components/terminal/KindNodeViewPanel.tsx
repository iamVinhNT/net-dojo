import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Eye, RotateCw } from 'lucide-react';
import type { KindNodeView } from '@net-dojo/shared';
import { PageState } from '@/components/layout/PageState.js';
import { IconButton } from '@/components/ui/icon-button.js';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.js';
import { tone } from '@/components/lab/tokens.js';
import { getKindNodeView } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';

const VIEW_OPTIONS: ReadonlyArray<{ value: KindNodeView; label: string }> = [
  { value: 'nft-ruleset', label: 'nft ruleset' },
  { value: 'iptables-save', label: 'iptables-save' },
  { value: 'ip-route', label: 'ip route' },
  { value: 'conntrack', label: 'conntrack' },
];

export interface KindNodeViewPanelProps {
  node: string;
}

export const KindNodeViewPanel: React.FC<KindNodeViewPanelProps> = ({ node }) => {
  const [view, setView] = useState<KindNodeView>('nft-ruleset');

  const viewQuery = useQuery({
    queryKey: queryKeys.k8s.nodeView(node, view),
    queryFn: () => getKindNodeView(node, view),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="kind-node-view-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Eye className="size-3.5" aria-hidden="true" />
            <span>Read-only view on</span>
            <code className="font-mono text-foreground">{node}</code>
          </span>
        </div>
        <IconButton
          type="button"
          variant="outline"
          label="Refresh node view"
          aria-busy={viewQuery.isFetching}
          data-testid="node-view-refresh-button"
          onClick={() => {
            if (!viewQuery.isFetching) void viewQuery.refetch();
          }}
        >
          <RotateCw
            className={cn(viewQuery.isFetching && 'animate-spin motion-reduce:animate-none')}
            aria-hidden="true"
          />
        </IconButton>
      </div>

      <ToggleGroup
        type="single"
        value={view}
        onValueChange={(v) => {
          if (v) setView(v as KindNodeView);
        }}
        aria-label="Node view command"
        data-testid="node-view-selector"
        className="flex-wrap justify-start"
      >
        {VIEW_OPTIONS.map((opt) => (
          <ToggleGroupItem
            key={opt.value}
            value={opt.value}
            variant="outline"
            size="sm"
            data-testid={`node-view-option-${opt.value}`}
            className="min-h-11 font-mono text-xs lg:min-h-8"
          >
            {opt.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {viewQuery.isLoading && (
        <PageState variant="loading" label={`Loading ${view} for ${node}`} />
      )}

      {viewQuery.isError && (
        <PageState
          variant="error"
          title={`Could not load ${view} for ${node}`}
          error={viewQuery.error}
          onRetry={() => void viewQuery.refetch()}
        />
      )}

      {!viewQuery.isLoading && !viewQuery.isError && viewQuery.data && (
        <>
          {viewQuery.data.truncated && (
            <div
              role="status"
              data-testid="node-view-truncated"
              className={cn(
                'flex items-center gap-2 rounded-md border border-warning/40 px-3 py-2 text-xs',
                tone('warningPanel')
              )}
            >
              <AlertTriangle className={cn('size-3.5 shrink-0', tone('warningPanelIcon'))} aria-hidden="true" />
              <span>Output truncated at 256 KiB.</span>
            </div>
          )}

          <pre
            tabIndex={0}
            role="region"
            aria-label={`${node} ${view} output`}
            data-testid="node-view-output"
            className="min-h-0 flex-1 overflow-auto rounded-lg border border-console-border bg-console p-3 font-mono text-xs whitespace-pre text-console-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {viewQuery.data.output || '(empty output)'}
          </pre>
        </>
      )}
    </div>
  );
};
