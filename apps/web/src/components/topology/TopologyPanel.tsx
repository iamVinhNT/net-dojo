import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Network, RotateCw } from 'lucide-react';
import { PageState } from '@/components/layout/PageState.js';
import { IconButton } from '@/components/ui/icon-button.js';
import { tone } from '@/components/lab/tokens.js';
import { getLabTopology } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import { buildTopologyLayout } from './topology-layout.js';
import { ExamRunningState } from '@/components/lab/ExamRunningState.js';

export interface TopologyPanelProps {
  labId: string;
  started: boolean;
  /** False for dind/k8s labs that declare no network topology. */
  hasTopology?: boolean;
  /** An exam owns the sandbox: say so instead of "Start the lab first". */
  examRunning?: boolean;
  /** Visible state: only fetches when active or after Start/Check/Reset. */
  active?: boolean;
  className?: string;
}

function formatReadAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export const TopologyPanel: React.FC<TopologyPanelProps> = ({
  labId,
  started,
  hasTopology = true,
  examRunning = false,
  active = true,
  className,
}) => {
  const topologyQuery = useQuery({
    queryKey: queryKeys.labs.topology(labId),
    queryFn: () => getLabTopology(labId),
    enabled: hasTopology && started && active && !examRunning,
  });

  const data = topologyQuery.data;
  // Inner width of the diagram box; the layout wraps hop columns to fit it (no sideways scroll).
  const [availableWidth, setAvailableWidth] = useState<number | undefined>(undefined);
  const observerRef = useRef<ResizeObserver | null>(null);
  const wrapperRef = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el) return;
    const measure = () => setAvailableWidth(el.clientWidth - 16); // p-2 on both sides
    measure();
    observerRef.current = new ResizeObserver(measure);
    observerRef.current.observe(el);
  }, []);
  const layout = useMemo(
    () => (data ? buildTopologyLayout(data.declared, data.live, availableWidth) : null),
    [data, availableWidth]
  );

  if (!hasTopology) {
    return (
      <div className={cn('p-4', className)} data-testid="topology-not-applicable">
        <PageState
          variant="empty"
          icon={<Network className="size-5" aria-hidden="true" />}
          message="This lab has no network topology."
        />
      </div>
    );
  }

  if (examRunning) {
    return (
      <ExamRunningState
        testId="topology-exam-running"
        icon={<Network className="size-5" aria-hidden="true" />}
        className={className}
      />
    );
  }

  if (!started) {
    return (
      <div className={cn('p-4', className)} data-testid="topology-not-started">
        <PageState
          variant="empty"
          icon={<Network className="size-5" aria-hidden="true" />}
          title="Start the lab to view topology"
          message="Start the lab first to inspect its live interfaces, addresses, and routes."
        />
      </div>
    );
  }

  if (topologyQuery.isLoading) {
    return (
      <div className={cn('p-4', className)} data-testid="topology-loading">
        <PageState variant="loading" label="Loading live topology" />
      </div>
    );
  }

  if (topologyQuery.isError) {
    return (
      <div className={cn('p-4', className)} data-testid="topology-error">
        <PageState
          variant="error"
          title="Could not load topology"
          error={topologyQuery.error}
          onRetry={() => void topologyQuery.refetch()}
        />
      </div>
    );
  }

  if (!data || !layout) {
    return (
      <div className={cn('p-4', className)} data-testid="topology-empty">
        <PageState variant="empty" message="No topology data was returned for this lab." />
      </div>
    );
  }

  const nodeCount = data.declared.nodes.length;
  const linkCount = data.declared.links.length;
  const ariaLabel = `${nodeCount} ${nodeCount === 1 ? 'node' : 'nodes'}, ${linkCount} ${linkCount === 1 ? 'link' : 'links'}; details in the tables below.`;

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3', className)} data-testid="topology-panel">
      <div className="flex items-center justify-between gap-2">
        <span data-testid="topology-read-at" className="font-mono text-xs text-muted-foreground tabular-nums">
          Read at {formatReadAt(data.readAt)}
        </span>
        <IconButton
          type="button"
          variant="outline"
          label="Refresh topology"
          aria-busy={topologyQuery.isFetching}
          data-testid="topology-refresh-button"
          onClick={() => {
            if (!topologyQuery.isFetching) void topologyQuery.refetch();
          }}
        >
          <RotateCw
            className={cn(topologyQuery.isFetching && 'animate-spin motion-reduce:animate-none')}
            aria-hidden="true"
          />
        </IconButton>
      </div>

      <div
        ref={wrapperRef}
        data-testid="topology-svg-wrapper"
        className="shrink-0 overflow-x-auto rounded-lg border border-border bg-background p-2"
      >
        <svg
          role="img"
          aria-label={ariaLabel}
          data-testid="topology-svg"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          style={{ minWidth: `${layout.width}px`, width: `${layout.width}px` }}
          className="h-auto"
        >
          {/* Links */}
          {layout.links.map((link, idx) => {
            if (link.kind === 'veth') {
              const stroke = link.down ? 'var(--danger)' : 'var(--muted-foreground)';
              const dash = link.down ? '6 4' : undefined;
              const isStraight = link.points.length === 2;
              const p0 = link.points[0]!;
              const p1 = link.points[1]!;
              const pathD = link.points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
              return (
                <g key={`veth-${idx}`} data-testid={`topology-link-veth-${idx}`} data-down={link.down ? 'true' : 'false'}>
                  {isStraight ? (
                    <line
                      x1={p0.x}
                      y1={p0.y}
                      x2={p1.x}
                      y2={p1.y}
                      stroke={stroke}
                      strokeWidth={2}
                      strokeDasharray={dash}
                    />
                  ) : (
                    <path
                      d={pathD}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={2}
                      strokeDasharray={dash}
                    />
                  )}
                  <text
                    x={link.fromLabel.x}
                    y={link.fromLabel.y}
                    textAnchor={link.fromLabel.anchor}
                    fill="var(--muted-foreground)"
                    fontSize="12"
                    className="font-mono"
                  >
                    {link.fromIface}
                  </text>
                  <text
                    x={link.toLabel.x}
                    y={link.toLabel.y}
                    textAnchor={link.toLabel.anchor}
                    fill="var(--muted-foreground)"
                    fontSize="12"
                    className="font-mono"
                  >
                    {link.toIface}
                  </text>
                  {link.down && (
                    <text
                      x={link.downLabel.x}
                      y={link.downLabel.y}
                      textAnchor={link.downLabel.anchor}
                      fill="var(--danger)"
                      fontSize="12"
                      fontWeight={600}
                    >
                      down
                    </text>
                  )}
                </g>
              );
            }

            return (
              <g key={`bridge-${link.name}`} data-testid={`topology-link-bridge-${link.name}`}>
                {link.members.map((m, mIdx) => (
                  <g key={`${m.node}-${m.iface}-${mIdx}`} data-down={m.down ? 'true' : 'false'}>
                    <line
                      x1={link.x}
                      y1={link.y}
                      x2={m.x}
                      y2={m.y}
                      stroke={m.down ? 'var(--danger)' : 'var(--muted-foreground)'}
                      strokeWidth={2}
                      strokeDasharray={m.down ? '6 4' : undefined}
                    />
                    {m.down && (
                      <text
                        x={(link.x + m.x) / 2}
                        y={(link.y + m.y) / 2 + 12}
                        textAnchor="middle"
                        fill="var(--danger)"
                        fontSize="12"
                        fontWeight={600}
                      >
                        down
                      </text>
                    )}
                  </g>
                ))}
                <rect
                  x={link.x - link.width / 2}
                  y={link.y - 12}
                  width={link.width}
                  height={24}
                  rx={4}
                  fill="var(--card)"
                  stroke="var(--input)"
                  strokeWidth={1}
                />
                <text
                  x={link.x}
                  y={link.y + 4}
                  textAnchor="middle"
                  fill="var(--foreground)"
                  fontSize="12"
                  fontWeight={600}
                  className="font-mono"
                >
                  {link.name}
                </text>
              </g>
            );
          })}

          {/* Nodes */}
          {layout.nodes.map((node) => {
            let lineY = node.y + 44;
            return (
              <g key={node.name} data-testid={`topology-node-${node.name}`}>
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={6}
                  fill="var(--card)"
                  stroke="var(--input)"
                  strokeWidth={1}
                />
                <text
                  x={node.x + 12}
                  y={node.y + 22}
                  fill="var(--foreground)"
                  fontSize="12"
                  fontWeight={600}
                  className="font-mono"
                >
                  {node.name}
                </text>
                <line
                  x1={node.x}
                  y1={node.y + 30}
                  x2={node.x + node.width}
                  y2={node.y + 30}
                  stroke="var(--border)"
                  strokeWidth={1}
                />
                {node.interfaces.map((iface) => {
                  const headerY = lineY;
                  lineY += 18;
                  const addrs = iface.addresses;
                  const missing = iface.missingAddresses;
                  return (
                    <g key={iface.name}>
                      <text
                        x={node.x + 12}
                        y={headerY}
                        fill={iface.up ? 'var(--foreground)' : 'var(--danger)'}
                        fontSize="12"
                        className="font-mono"
                      >
                        {iface.name} {iface.up ? '' : '(down)'}
                      </text>
                      {addrs.map((addr) => {
                        const ay = lineY;
                        lineY += 18;
                        return (
                          <text
                            key={addr}
                            x={node.x + 20}
                            y={ay}
                            fill="var(--muted-foreground)"
                            fontSize="12"
                            className="font-mono"
                          >
                            {addr}
                          </text>
                        );
                      })}
                      {missing.map((addr) => {
                        const my = lineY;
                        lineY += 18;
                        return (
                          <text
                            key={`missing-${addr}`}
                            x={node.x + 20}
                            y={my}
                            fill="var(--warning)"
                            fontSize="12"
                            className="font-mono"
                          >
                            expected {addr}, not set
                          </text>
                        );
                      })}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Screen-reader & close-reading tables */}
      <div className="space-y-4">
        <section aria-labelledby="topology-interfaces-heading" className="space-y-2">
          <h3 id="topology-interfaces-heading" className="text-sm font-semibold text-foreground">
            Interfaces
          </h3>
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full border-collapse text-left text-xs" data-testid="topology-interfaces-table">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Node</th>
                  <th className="px-3 py-2 font-medium">Interface</th>
                  <th className="px-3 py-2 font-medium">State</th>
                  <th className="px-3 py-2 font-medium">Addresses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {data.live.flatMap((nodeState) =>
                  nodeState.interfaces.map((iface) => {
                    const expected = data.declared.addresses[`${nodeState.node}:${iface.name}`] ?? [];
                    const missing = expected.filter((a) => !iface.addresses.includes(a));
                    return (
                      <tr key={`${nodeState.node}:${iface.name}`}>
                        <td className="px-3 py-2 text-foreground">{nodeState.node}</td>
                        <td className="px-3 py-2 text-foreground">{iface.name}</td>
                        <td className={cn('px-3 py-2 font-semibold', iface.up ? tone('statusSuccessText') : tone('statusDangerText'))}>
                          {iface.up ? 'up' : 'down'}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          <div className="flex flex-col gap-0.5">
                            {iface.addresses.length === 0 && missing.length === 0 ? '—' : null}
                            {iface.addresses.map((a) => (
                              <span key={a} className="text-foreground">{a}</span>
                            ))}
                            {missing.map((a) => (
                              <span key={`m-${a}`} className={tone('statusWarningText')}>
                                expected {a}, not set
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="topology-routes-heading" className="space-y-2">
          <h3 id="topology-routes-heading" className="text-sm font-semibold text-foreground">
            Routes
          </h3>
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full border-collapse text-left text-xs" data-testid="topology-routes-table">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Node</th>
                  <th className="px-3 py-2 font-medium">Destination</th>
                  <th className="px-3 py-2 font-medium">Via</th>
                  <th className="px-3 py-2 font-medium">Device</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {data.live.flatMap((nodeState) =>
                  nodeState.routes.map((route, idx) => (
                    <tr key={`${nodeState.node}-route-${idx}`}>
                      <td className="px-3 py-2 text-foreground">{nodeState.node}</td>
                      <td className="px-3 py-2 text-foreground">{route.to}</td>
                      <td className="px-3 py-2 text-muted-foreground">{route.via ?? '—'}</td>
                      <td className="px-3 py-2 text-muted-foreground">{route.dev ?? '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
