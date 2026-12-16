import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RotateCw, Terminal as TerminalIcon } from 'lucide-react';
import { MAX_TERMINAL_SESSIONS, type TerminalSessionSummary } from '@net-dojo/shared';
import { PageState } from '@/components/layout/PageState.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { IconButton } from '@/components/ui/icon-button.js';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.js';
import { tone } from '@/components/lab/tokens.js';
import { createTerminalSession, deleteTerminalSession } from '@/lib/api.js';
import { cn } from '@/lib/utils.js';
import { TerminalView } from './TerminalView.js';
import type { TerminalClosedInfo, TerminalConnectionState } from './types.js';

export interface NodeTerminalPanelProps {
  nodes: readonly string[];
  started: boolean;
  /** Incrementing key (e.g. when Start/Reset runs) clears cached sessions so fresh ones open. */
  resetEpoch?: number;
  onLeave?: () => void;
  className?: string;
  heightClassName?: string;
}

interface NodeSessionEntry {
  session: TerminalSessionSummary;
  lastUsedAt: number;
}

const CONNECTION_LABELS: Record<TerminalConnectionState['kind'], { label: string; className: string }> = {
  connecting: { label: 'Connecting', className: tone('badgeInProgress') },
  open: { label: 'Connected', className: tone('badgeCompleted') },
  closed: { label: 'Disconnected', className: tone('badgeNotStarted') },
  error: { label: 'Error', className: tone('badgeAssisted') },
};

export const NodeTerminalPanel: React.FC<NodeTerminalPanelProps> = ({
  nodes,
  started,
  resetEpoch = 0,
  onLeave,
  className,
  heightClassName,
}) => {
  const [activeNode, setActiveNode] = useState<string>(() => nodes[0] ?? '');
  const [sessions, setSessions] = useState<Record<string, NodeSessionEntry>>({});
  const [openingNode, setOpeningNode] = useState<string | null>(null);
  const [openError, setOpenError] = useState<unknown>(null);
  const [connectionState, setConnectionState] = useState<TerminalConnectionState>({ kind: 'connecting' });
  const [connectionKey, setConnectionKey] = useState(0);
  const [resetNotice, setResetNotice] = useState(false);
  const [evictedNotice, setEvictedNotice] = useState<string | null>(null);

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const activeNodeRef = useRef(activeNode);
  activeNodeRef.current = activeNode;

  // Keep activeNode valid if lab nodes change
  useEffect(() => {
    if (nodes.length > 0 && !nodes.includes(activeNode)) {
      setActiveNode(nodes[0]!);
    }
  }, [nodes, activeNode]);

  // Clear local session map on lab Start/Reset or when lab is not started
  useEffect(() => {
    setSessions({});
    setOpenError(null);
    setResetNotice(false);
    setEvictedNotice(null);
  }, [started, resetEpoch]);

  const openSessionForNode = useCallback(async (node: string, forceNew = false) => {
    if (!node) return;
    setOpenError(null);
    setResetNotice(false);

    const existing = sessionsRef.current[node];
    if (existing && !forceNew) {
      setSessions((prev) => ({
        ...prev,
        [node]: { ...existing, lastUsedAt: Date.now() },
      }));
      return;
    }

    setOpeningNode(node);
    try {
      const currentEntries = Object.entries(sessionsRef.current).filter(([n]) => n !== node);
      if (existing && forceNew) {
        await deleteTerminalSession(existing.session.id).catch(() => undefined);
      } else if (currentEntries.length >= MAX_TERMINAL_SESSIONS) {
        currentEntries.sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);
        const [evictNode, evictEntry] = currentEntries[0]!;
        await deleteTerminalSession(evictEntry.session.id).catch(() => undefined);
        setSessions((prev) => {
          const next = { ...prev };
          delete next[evictNode];
          return next;
        });
        setEvictedNotice(`Closed oldest idle session (${evictNode}) to stay within ${MAX_TERMINAL_SESSIONS} sessions.`);
      }

      const created = await createTerminalSession(node);
      setSessions((prev) => ({
        ...prev,
        [node]: { session: created, lastUsedAt: Date.now() },
      }));
      setConnectionKey((k) => k + 1);
    } catch (err) {
      setOpenError(err);
    } finally {
      setOpeningNode((cur) => (cur === node ? null : cur));
    }
  }, []);

  // Automatically open session for activeNode when started
  useEffect(() => {
    if (!started || !activeNode) return;
    if (!sessionsRef.current[activeNode] && openingNode !== activeNode && !openError) {
      void openSessionForNode(activeNode);
    }
  }, [started, activeNode, openingNode, openError, openSessionForNode]);

  const handleClosed = useCallback((info: TerminalClosedInfo) => {
    if (info.kind === 'reset') {
      setResetNotice(true);
      const node = activeNodeRef.current;
      setSessions((prev) => {
        const next = { ...prev };
        delete next[node];
        return next;
      });
    }
  }, []);

  if (!started) {
    return (
      <div className={cn('p-4', className)} data-testid="terminal-not-started">
        <PageState
          variant="empty"
          icon={<TerminalIcon className="size-5" aria-hidden="true" />}
          title="Start the lab to open a shell"
          message="Start the lab first to create its network namespaces and connect to node shells."
        />
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
      <div className={cn('p-4', className)} data-testid="terminal-no-nodes">
        <PageState variant="empty" message="This lab has no nodes." />
      </div>
    );
  }

  const activeSession = sessions[activeNode]?.session;
  const connBadge = CONNECTION_LABELS[connectionState.kind];

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col gap-3 p-3', className)} data-testid="node-terminal-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          type="single"
          value={activeNode}
          onValueChange={(value) => {
            if (value) {
              setOpenError(null);
              setActiveNode(value);
              void openSessionForNode(value);
            }
          }}
          aria-label="Lab nodes"
          data-testid="terminal-node-bar"
          className="flex-wrap justify-start"
        >
          {nodes.map((node) => (
            <ToggleGroupItem
              key={node}
              value={node}
              variant="outline"
              size="sm"
              data-testid={`terminal-node-${node}`}
              className="font-mono text-xs min-h-11 lg:min-h-8"
            >
              {node}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {evictedNotice && (
          <p data-testid="terminal-evicted-notice" className="text-xs text-muted-foreground">
            {evictedNotice}
          </p>
        )}
      </div>

      {openingNode === activeNode && (
        <div role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground" data-testid="terminal-loading">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span>Opening shell on <code className="font-mono">{activeNode}</code>...</span>
        </div>
      )}

      {openingNode !== activeNode && Boolean(openError) && (
        <PageState
          variant="error"
          title={`Could not open shell on ${activeNode}`}
          error={openError}
          onRetry={() => void openSessionForNode(activeNode, true)}
        />
      )}

      {openingNode !== activeNode && !openError && resetNotice && !activeSession && (
        <div
          role="status"
          data-testid="terminal-reset-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
        >
          <p className="text-foreground">
            The sandbox was reset or deleted, so the shell on <code className="font-mono">{activeNode}</code> closed.
          </p>
          <Button
            type="button"
            size="sm"
            data-testid="terminal-reopen-button"
            onClick={() => void openSessionForNode(activeNode, true)}
          >
            Reopen shell
          </Button>
        </div>
      )}

      {openingNode !== activeNode && !openError && activeSession && (
        <TerminalView
          key={`${activeSession.id}-${connectionKey}`}
          sessionId={activeSession.id}
          token={activeSession.token}
          connectionKey={connectionKey}
          onStateChange={setConnectionState}
          onClosed={handleClosed}
          onLeave={onLeave}
          heightClassName={heightClassName}
          toolbarLeading={
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-foreground">{activeNode}</span>
              <Badge
                variant="secondary"
                data-testid="terminal-connection-badge"
                className={cn('rounded-full px-2 py-0.5 text-xs font-medium', connBadge.className)}
              >
                {connBadge.label}
              </Badge>
            </div>
          }
          toolbarActions={
            <IconButton
              type="button"
              variant="outline"
              label="Reconnect"
              data-testid="terminal-reconnect-button"
              onClick={() => void openSessionForNode(activeNode, true)}
            >
              <RotateCw aria-hidden="true" />
            </IconButton>
          }
        />
      )}
    </div>
  );
};
