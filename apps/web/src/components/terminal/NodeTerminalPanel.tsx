import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RotateCw, Terminal as TerminalIcon } from 'lucide-react';
import { MAX_TERMINAL_SESSIONS, type EnvName, type TerminalSessionSummary } from '@net-dojo/shared';
import { PageState } from '@/components/layout/PageState.js';
import { Badge } from '@/components/ui/badge.js';
import { Button } from '@/components/ui/button.js';
import { IconButton } from '@/components/ui/icon-button.js';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.js';
import { tone } from '@/components/lab/tokens.js';
import { createTerminalSession, deleteTerminalSession, getKindNodes, getTerminalSessions } from '@/lib/api.js';
import { cn } from '@/lib/utils.js';
import { KindNodeViewPanel } from './KindNodeViewPanel.js';
import { TerminalView } from './TerminalView.js';
import type { TerminalClosedInfo, TerminalConnectionState } from './types.js';
import { ExamRunningState } from '@/components/lab/ExamRunningState.js';

export interface NodeTerminalPanelProps {
  nodes: readonly string[];
  env?: EnvName;
  started: boolean;
  /** An exam owns the sandbox: say so instead of "Start the lab first". */
  examRunning?: boolean;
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

function describeDisconnect(code: number): string {
  switch (code) {
    case 1006:
      return 'Connection lost unexpectedly (code 1006). Click Reconnect to reattach.';
    case 1011:
      return 'The shell process exited or failed (code 1011). Click Reconnect to start a fresh shell.';
    case 1008:
      return 'Connection rejected by terminal policy (code 1008). Click Reconnect to try again.';
    default:
      return `Terminal disconnected (code ${code}). Click Reconnect to reattach.`;
  }
}

export const NodeTerminalPanel: React.FC<NodeTerminalPanelProps> = ({
  nodes,
  env = 'sandbox',
  started,
  examRunning = false,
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
  const [endedNotice, setEndedNotice] = useState<number | null>(null);
  const [cleanedLeftovers, setCleanedLeftovers] = useState(false);

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const activeNodeRef = useRef(activeNode);
  activeNodeRef.current = activeNode;
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const owned = Object.values(sessionsRef.current);
      sessionsRef.current = {};
      for (const entry of owned) {
        void deleteTerminalSession(entry.session.id).catch(() => undefined);
      }
    };
  }, []);

  // Clean up any leftover sandbox sessions from a previous crash/reload on mount (bounded by 3 s timeout)
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 3_000);
        });
        const existing = await Promise.race([getTerminalSessions(), timeout]);
        const ownedIds = new Set(Object.values(sessionsRef.current).map((e) => e.session.id));
        const leftovers = existing.filter((s) => s.env === env && !ownedIds.has(s.id));
        await Promise.all(leftovers.map((s) => deleteTerminalSession(s.id).catch(() => undefined)));
      } catch {
        // Best-effort cleanup; session creation will surface any real API error.
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (!cancelled) setCleanedLeftovers(true);
      }
    })();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [env]);

  const [kindNodes, setKindNodes] = useState<string[]>([]);
  const [kindNodesError, setKindNodesError] = useState<string | null>(null);

  useEffect(() => {
    if (env !== 'k8s' || !started || examRunning) {
      setKindNodes([]);
      setKindNodesError(null);
      return;
    }
    let cancelled = false;
    setKindNodesError(null);
    void getKindNodes()
      .then((res) => {
        if (!cancelled) {
          setKindNodes(res.nodes);
          setKindNodesError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setKindNodes([]);
          setKindNodesError('Could not load kind nodes for read-only views.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [env, started, examRunning]);

  const isViewTarget = activeNode.startsWith('view:');
  const selectedKindNode = isViewTarget ? activeNode.slice('view:'.length) : null;

  // Keep activeNode valid if lab nodes or kind nodes change
  useEffect(() => {
    const validViewTargets = kindNodes.map((n) => `view:${n}`);
    if (nodes.length > 0 && !nodes.includes(activeNode) && !validViewTargets.includes(activeNode)) {
      setActiveNode(nodes[0]!);
    }
  }, [nodes, kindNodes, activeNode]);

  // Clear local session map on lab Start/Reset or when lab is not started
  useEffect(() => {
    sessionsRef.current = {};
    setSessions({});
    setOpenError(null);
    setResetNotice(false);
    setEndedNotice(null);
    setEvictedNotice(null);
  }, [started, resetEpoch]);

  const openSessionForNode = useCallback(async (node: string, forceNew = false) => {
    if (!node) return;
    setOpenError(null);
    setResetNotice(false);
    setEndedNotice(null);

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
        if (!mountedRef.current) return;
        const nextMap = { ...sessionsRef.current };
        delete nextMap[evictNode];
        sessionsRef.current = nextMap;
        setSessions(nextMap);
        setEvictedNotice(`Closed oldest idle session (${evictNode}) to stay within ${MAX_TERMINAL_SESSIONS} sessions.`);
      }

      const created = await createTerminalSession(node, env);
      if (!mountedRef.current) {
        void deleteTerminalSession(created.id).catch(() => undefined);
        return;
      }
      const updated = {
        ...sessionsRef.current,
        [node]: { session: created, lastUsedAt: Date.now() },
      };
      sessionsRef.current = updated;
      setSessions(updated);
      setConnectionKey((k) => k + 1);
    } catch (err) {
      if (mountedRef.current) setOpenError(err);
    } finally {
      if (mountedRef.current) {
        setOpeningNode((cur) => (cur === node ? null : cur));
      }
    }
  }, [env]);

  // Automatically open session for activeNode when started, after leftover cleanup, and on resetEpoch
  useEffect(() => {
    if (!started || !cleanedLeftovers || !activeNode || activeNode.startsWith('view:')) return;
    if (!sessionsRef.current[activeNode] && openingNode !== activeNode && !openError && !resetNotice && endedNotice === null) {
      void openSessionForNode(activeNode);
    }
  }, [started, cleanedLeftovers, activeNode, resetEpoch, openingNode, openError, resetNotice, endedNotice, openSessionForNode]);

  const handleClosed = useCallback((info: TerminalClosedInfo) => {
    if (info.kind === 'reset') {
      // 1001 means the sandbox container was recreated/deleted, so ALL cached sessions are dead.
      sessionsRef.current = {};
      setSessions({});
      setResetNotice(true);
      return;
    }
    if (info.code === 1000) {
      const node = activeNodeRef.current;
      const nextMap = { ...sessionsRef.current };
      delete nextMap[node];
      sessionsRef.current = nextMap;
      setSessions(nextMap);
      setEndedNotice(1000);
    }
  }, []);

  const handleReconnect = useCallback(() => {
    const node = activeNodeRef.current;
    const active = sessionsRef.current[node];
    if (!active || (connectionState.kind === 'closed' && (connectionState.code === 1008 || connectionState.code === 1011 || connectionState.code === 1000))) {
      void openSessionForNode(node, true);
      return;
    }
    void (async () => {
      try {
        const list = await getTerminalSessions();
        if (!mountedRef.current) return;
        if (list.some((s) => s.id === active.session.id)) {
          setConnectionKey((k) => k + 1);
          return;
        }
      } catch {
        // Fall through to opening a fresh session if check fails.
      }
      if (mountedRef.current) {
        void openSessionForNode(node, true);
      }
    })();
  }, [connectionState, openSessionForNode]);

  if (examRunning) {
    return (
      <ExamRunningState
        testId="terminal-exam-running"
        icon={<TerminalIcon className="size-5" aria-hidden="true" />}
        className={className}
      />
    );
  }

  if (!started) {
    const startMessage =
      env === 'dind'
        ? 'Start the lab first to start the Docker-in-Docker container and open a shell.'
        : env === 'k8s'
          ? 'Start the lab first to prepare its namespaces and connect to the workstation shell.'
          : 'Start the lab first to create its network namespaces and connect to node shells.';
    return (
      <div className={cn('p-4', className)} data-testid="terminal-not-started">
        <PageState
          variant="empty"
          icon={<TerminalIcon className="size-5" aria-hidden="true" />}
          title="Start the lab to open a shell"
          message={startMessage}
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
              if (!value.startsWith('view:')) {
                void openSessionForNode(value);
              }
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
          {kindNodes.map((kNode) => (
            <ToggleGroupItem
              key={`view:${kNode}`}
              value={`view:${kNode}`}
              variant="outline"
              size="sm"
              data-testid={`terminal-node-view-${kNode}`}
              className="font-mono text-xs min-h-11 lg:min-h-8"
            >
              {kNode} (view)
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {kindNodesError && (
          <p role="status" data-testid="kind-nodes-error" className={cn('text-xs', tone('statusWarningText'))}>
            {kindNodesError}
          </p>
        )}
        {evictedNotice && (
          <p data-testid="terminal-evicted-notice" className="text-xs text-muted-foreground">
            {evictedNotice}
          </p>
        )}
      </div>

      {selectedKindNode ? (
        <KindNodeViewPanel node={selectedKindNode} />
      ) : (
        <>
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
                {env === 'dind'
                  ? 'The Docker-in-Docker environment was reset or deleted'
                  : env === 'k8s'
                    ? 'The lab environment was reset or deleted'
                    : 'The sandbox was reset or deleted'}
                , so the shell on <code className="font-mono">{activeNode}</code> closed.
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

          {openingNode !== activeNode && !openError && endedNotice !== null && !activeSession && (
            <div
              role="status"
              data-testid="terminal-disconnected-status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
            >
              <span>{describeDisconnect(endedNotice)}</span>
              <Button
                type="button"
                size="sm"
                data-testid="terminal-reconnect-button"
                onClick={() => void openSessionForNode(activeNode, true)}
              >
                Reconnect
              </Button>
            </div>
          )}

          {openingNode !== activeNode && !openError && activeSession && (
            <>
              {connectionState.kind === 'closed' && (
                <div
                  role="status"
                  data-testid="terminal-disconnected-status"
                  className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
                >
                  {describeDisconnect(connectionState.code)}
                </div>
              )}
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
                    onClick={handleReconnect}
                  >
                    <RotateCw aria-hidden="true" />
                  </IconButton>
                }
              />
            </>
          )}
        </>
      )}
    </div>
  );
};
