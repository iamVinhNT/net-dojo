import React, { useEffect, useId, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Info, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { IconButton } from '@/components/ui/icon-button.js';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip.js';
import { useUiStore } from '@/stores/ui-store.js';
import { cn } from '@/lib/utils.js';
import {
  buildTerminalWsUrl,
  classifyClose,
  decodeServerMessage,
  encodeFirstFrame,
  encodeInput,
  encodeResize,
  TERMINAL_SUBPROTOCOLS,
} from './protocol.js';
import { terminalThemes } from './theme.js';
import type { TerminalClosedInfo, TerminalConnectionState } from './types.js';

const RESIZE_DEBOUNCE_MS = 150;
const WS_OPEN = 1;
const TERMINAL_FONT = '"JetBrains Mono Variable", ui-monospace, Menlo, "DejaVu Sans Mono", monospace';

export interface TerminalViewProps {
  sessionId: string;
  token: string;
  connectionKey: number;
  onStateChange?: (state: TerminalConnectionState) => void;
  onClosed?: (info: TerminalClosedInfo) => void;
  onLeave?: () => void;
  className?: string;
  heightClassName?: string;
  toolbarLeading?: React.ReactNode;
  toolbarActions?: React.ReactNode;
  banner?: React.ReactNode;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function defaultLeave(): void {
  const main = document.getElementById('main-content');
  if (main) {
    main.focus();
  } else if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  sessionId,
  token,
  connectionKey,
  onStateChange,
  onClosed,
  onLeave,
  className,
  heightClassName = 'h-[min(60vh,34rem)] min-h-[16rem]',
  toolbarLeading,
  toolbarActions,
  banner,
}) => {
  const [tipsOpen, setTipsOpen] = useState(false);
  const theme = useUiStore((s) => s.theme);
  const hintId = useId();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const leaveButtonRef = useRef<HTMLButtonElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const themeRef = useRef(theme);
  const onStateChangeRef = useRef(onStateChange);
  const onClosedRef = useRef(onClosed);
  themeRef.current = theme;
  onStateChangeRef.current = onStateChange;
  onClosedRef.current = onClosed;

  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.theme = { ...terminalThemes[theme] };
  }, [theme]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let url: string;
    try {
      url = buildTerminalWsUrl(sessionId, token);
    } catch (err) {
      onStateChangeRef.current?.({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Invalid terminal session.',
      });
      return;
    }

    onStateChangeRef.current?.({ kind: 'connecting' });

    const term = new Terminal({
      cursorBlink: !prefersReducedMotion(),
      fontFamily: TERMINAL_FONT,
      fontSize: 14,
      scrollback: 5000,
      theme: { ...terminalThemes[themeRef.current] },
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);

    const safeFit = () => {
      try {
        fit.fit();
      } catch {
        // The host can have zero size while hidden; the next resize fits it.
      }
    };
    safeFit();

    void document.fonts?.load(`14px ${TERMINAL_FONT}`).then(() => {
      if (termRef.current !== term) return;
      term.options.fontFamily = TERMINAL_FONT;
      safeFit();
    });

    term.attachCustomKeyEventHandler((ev) => {
      if (
        ev.type === 'keydown' &&
        ev.key === 'Tab' &&
        ev.shiftKey &&
        !ev.ctrlKey &&
        !ev.altKey &&
        !ev.metaKey
      ) {
        ev.preventDefault();
        leaveButtonRef.current?.focus();
        return false;
      }
      return true;
    });

    let disposed = false;
    let wasOpen = false;
    const conn: { ws: WebSocket | null } = { ws: null };

    queueMicrotask(() => {
      if (disposed) return;
      const socket = new WebSocket(url, [...TERMINAL_SUBPROTOCOLS]);
      socket.binaryType = 'arraybuffer';
      conn.ws = socket;

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        wasOpen = true;
        safeFit();
        socket.send(encodeFirstFrame(term.cols, term.rows));
        onStateChangeRef.current?.({ kind: 'open' });
      };

      socket.onmessage = (ev: MessageEvent) => {
        if (disposed) return;
        const msg = decodeServerMessage(ev.data as ArrayBuffer | string);
        if (msg.kind === 'output') {
          term.write(msg.data);
        }
      };

      socket.onerror = () => {
        // Close event follows with the code.
      };

      socket.onclose = (ev: CloseEvent) => {
        if (disposed) return;
        onStateChangeRef.current?.({ kind: 'closed', code: ev.code });
        onClosedRef.current?.({ kind: classifyClose({ wasOpen, code: ev.code }), code: ev.code });
      };
    });

    const dataSub = term.onData((data) => {
      if (conn.ws && conn.ws.readyState === WS_OPEN) conn.ws.send(encodeInput(data));
    });
    const resizeSub = term.onResize(({ cols, rows }) => {
      if (conn.ws && conn.ws.readyState === WS_OPEN) conn.ws.send(encodeResize(cols, rows));
    });

    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      if (resizeTimer !== undefined) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(safeFit, RESIZE_DEBOUNCE_MS);
    });
    observer.observe(host);

    return () => {
      disposed = true;
      if (resizeTimer !== undefined) clearTimeout(resizeTimer);
      observer.disconnect();
      dataSub.dispose();
      resizeSub.dispose();
      if (conn.ws) {
        conn.ws.onopen = null;
        conn.ws.onmessage = null;
        conn.ws.onerror = null;
        conn.ws.onclose = null;
        conn.ws.close();
      }
      term.dispose();
      if (termRef.current === term) termRef.current = null;
    };
  }, [sessionId, token, connectionKey]);

  const hintText = 'Keys go to the shell. Press Shift+Tab to move focus out of the terminal.';

  return (
    <div data-testid="terminal-view" className={cn('flex min-h-0 min-w-0 flex-1 flex-col gap-2', className)}>
      <span id={hintId} className="sr-only">
        {hintText}
      </span>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs" data-testid="terminal-toolbar">
        {toolbarLeading}
        <span className="hidden text-muted-foreground sm:inline">Shift+Tab leaves</span>
        <div className="ml-auto flex items-center gap-1.5">
          <TooltipProvider delayDuration={300}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <Button
                    type="button"
                    variant={tipsOpen ? 'secondary' : 'ghost'}
                    size="icon-sm"
                    aria-label="Terminal keyboard shortcut"
                    aria-expanded={tipsOpen}
                    onClick={() => setTipsOpen((v) => !v)}
                    className="text-muted-foreground hover:text-foreground max-sm:size-11"
                    data-testid="terminal-tips-button"
                  >
                    <Info aria-hidden="true" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent sideOffset={4} className="max-w-xs">
                {hintText}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          {toolbarActions}
          <IconButton
            ref={leaveButtonRef}
            type="button"
            variant="outline"
            label="Leave terminal"
            onClick={onLeave ?? defaultLeave}
            data-testid="terminal-leave-button"
          >
            <LogOut aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {tipsOpen && (
        <p data-testid="terminal-tips-note" className="text-xs text-muted-foreground">
          {hintText}
        </p>
      )}
      {banner}
      <div
        role="group"
        aria-label="Terminal"
        aria-describedby={hintId}
        className="flex min-h-0 min-w-0 flex-1 flex-col rounded-md border border-border p-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring"
        style={{ backgroundColor: terminalThemes[theme].background }}
      >
        <div
          ref={hostRef}
          data-testid="terminal-host"
          className={cn('min-w-0 overflow-hidden', heightClassName)}
        />
      </div>
    </div>
  );
};
