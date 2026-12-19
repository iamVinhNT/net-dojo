import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NodeTerminalPanel } from '../src/components/terminal/NodeTerminalPanel.js';

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    loadAddon() {}
    open() {}
    write() {}
    dispose() {}
    attachCustomKeyEventHandler() {}
    onData() {
      return { dispose() {} };
    }
    onResize() {
      return { dispose() {} };
    }
  },
}));

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class MockFitAddon {
    fit() {}
  },
}));

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readonly url: string;
  readonly protocols: string | string[] | undefined;
  binaryType = 'blob';
  readyState = 0;
  sent: Array<string | Uint8Array> = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string | ArrayBuffer }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    MockWebSocket.instances.push(this);
  }

  send(data: string | Uint8Array) {
    this.sent.push(data);
  }

  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  triggerOpen() {
    this.readyState = 1;
    this.onopen?.();
  }

  triggerClose(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const TOKEN = 'a1'.repeat(32);

beforeEach(() => {
  MockWebSocket.instances = [];
  vi.stubGlobal('WebSocket', MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NodeTerminalPanel', () => {
  it('shows not-started empty state when lab is not started', () => {
    render(<NodeTerminalPanel nodes={['client', 'server']} started={false} />);
    expect(screen.getByTestId('terminal-not-started')).toBeInTheDocument();
  });

  it('shows no-nodes empty state when lab has no nodes', () => {
    render(<NodeTerminalPanel nodes={[]} started={true} />);
    expect(screen.getByTestId('terminal-no-nodes')).toBeInTheDocument();
  });

  it('shows open error with retry and handles 409 TERMINAL_BUSY', async () => {
    let attempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/terminal/sessions') && method === 'GET') {
          return jsonResponse(200, []);
        }
        if (url.endsWith('/api/terminal/sessions') && method === 'POST') {
          attempt += 1;
          if (attempt === 1) {
            return jsonResponse(409, { error: { code: 'TERMINAL_BUSY', message: 'Max 4 sessions' } });
          }
          return jsonResponse(201, {
            id: '000000000001',
            env: 'sandbox',
            node: 'client',
            token: TOKEN,
            createdAt: '2026-12-16T09:00:00.000Z',
          });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    render(<NodeTerminalPanel nodes={['client']} started={true} />);
    expect(await screen.findByText('The maximum number of terminal sessions is already open.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
  });

  it('evicts oldest idle session on 5th node and DELETEs it', async () => {
    let seq = 0;
    const deletedIds: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/terminal/sessions') && method === 'GET') {
          return jsonResponse(200, []);
        }
        if (url.endsWith('/api/terminal/sessions') && method === 'POST') {
          seq += 1;
          const body = JSON.parse(String(init?.body)) as { node: string };
          return jsonResponse(201, {
            id: String(seq).padStart(12, '0'),
            env: 'sandbox',
            node: body.node,
            token: TOKEN,
            createdAt: '2026-12-16T09:00:00.000Z',
          });
        }
        if (url.includes('/api/terminal/sessions/') && method === 'DELETE') {
          deletedIds.push(url.split('/').pop()!);
          return jsonResponse(200, { ok: true });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    const nodes = ['n1', 'n2', 'n3', 'n4', 'n5'];
    render(<NodeTerminalPanel nodes={nodes} started={true} />);

    for (const n of ['n1', 'n2', 'n3', 'n4', 'n5']) {
      if (n !== 'n1') fireEvent.click(screen.getByTestId(`terminal-node-${n}`));
      await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThanOrEqual(nodes.indexOf(n) + 1));
    }

    expect(deletedIds).toContain('000000000001');
    expect(screen.getByTestId('terminal-evicted-notice')).toHaveTextContent('n1');
  });

  it('reopens active shell after 1001 + resetEpoch bump and clears all cached sessions (B1)', async () => {
    let seq = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/terminal/sessions') && method === 'GET') {
          return jsonResponse(200, []);
        }
        if (url.endsWith('/api/terminal/sessions') && method === 'POST') {
          seq += 1;
          const body = JSON.parse(String(init?.body)) as { node: string };
          return jsonResponse(201, {
            id: String(seq).padStart(12, '0'),
            env: 'sandbox',
            node: body.node,
            token: TOKEN,
            createdAt: '2026-12-16T09:00:00.000Z',
          });
        }
        if (url.includes('/api/terminal/sessions/') && method === 'DELETE') {
          return jsonResponse(200, { ok: true });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    const { rerender } = render(<NodeTerminalPanel nodes={['client', 'server']} started={true} resetEpoch={0} />);
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
    act(() => MockWebSocket.instances[0]!.triggerOpen());

    // Switch to server so both client and server are cached
    fireEvent.click(screen.getByTestId('terminal-node-server'));
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(2));
    act(() => MockWebSocket.instances[1]!.triggerOpen());

    // Simulate API closing sockets with 1001 BEFORE Start/Reset response arrives
    act(() => {
      MockWebSocket.instances[1]!.triggerClose(1001);
    });
    expect(screen.getByTestId('terminal-reset-banner')).toBeInTheDocument();

    // Start/Reset finishes -> resetEpoch increments -> active node shell must reopen automatically!
    rerender(<NodeTerminalPanel nodes={['client', 'server']} started={true} resetEpoch={1} />);
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(3));
    expect(MockWebSocket.instances[2]!.url).toContain('000000000003');

    // Switching back to client must open a fresh session (000000000004), not reuse dead 000000000001
    fireEvent.click(screen.getByTestId('terminal-node-client'));
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(4));
    expect(MockWebSocket.instances[3]!.url).toContain('000000000004');
  });

  it('cleans up leftover sessions on mount and DELETEs owned sessions on unmount (B2)', async () => {
    let seq = 0;
    const deletedIds: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/terminal/sessions') && method === 'GET') {
          return jsonResponse(200, [
            { id: 'aaaaaaaaaaaa', env: 'sandbox', node: 'client', createdAt: '2026-12-16T08:00:00.000Z' },
          ]);
        }
        if (url.endsWith('/api/terminal/sessions') && method === 'POST') {
          seq += 1;
          return jsonResponse(201, {
            id: String(seq).padStart(12, '0'),
            env: 'sandbox',
            node: 'client',
            token: TOKEN,
            createdAt: '2026-12-16T09:00:00.000Z',
          });
        }
        if (url.includes('/api/terminal/sessions/') && method === 'DELETE') {
          deletedIds.push(url.split('/').pop()!);
          return jsonResponse(200, { ok: true });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    const { unmount } = render(<NodeTerminalPanel nodes={['client']} started={true} />);
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
    // Leftover session aaaaaaaaaaaa was cleaned up on mount
    expect(deletedIds).toContain('aaaaaaaaaaaa');

    unmount();
    await waitFor(() => expect(deletedIds).toContain('000000000001'));
  });

  it('opens a fresh session on Reconnect or node switch when server drops session with 1000', async () => {
    let seq = 0;
    let activeServerSessions: Array<{ id: string; env: string; node: string; token: string; createdAt: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/terminal/sessions') && method === 'GET') {
          return jsonResponse(200, activeServerSessions);
        }
        if (url.endsWith('/api/terminal/sessions') && method === 'POST') {
          seq += 1;
          const body = JSON.parse(String(init?.body)) as { node: string };
          const s = {
            id: String(seq).padStart(12, '0'),
            env: 'sandbox',
            node: body.node,
            token: TOKEN,
            createdAt: '2026-12-16T09:00:00.000Z',
          };
          activeServerSessions = [s];
          return jsonResponse(201, s);
        }
        if (url.includes('/api/terminal/sessions/') && method === 'DELETE') {
          return jsonResponse(200, { ok: true });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    render(<NodeTerminalPanel nodes={['client', 'server']} started={true} />);
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
    act(() => MockWebSocket.instances[0]!.triggerOpen());

    // Server drops session on idle timeout (close 1000) and removes it from server list
    activeServerSessions = [];
    act(() => MockWebSocket.instances[0]!.triggerClose(1000));

    expect(await screen.findByTestId('terminal-disconnected-status')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('terminal-reconnect-button'));

    await waitFor(() => expect(MockWebSocket.instances.length).toBe(2));
    expect(MockWebSocket.instances[1]!.url).toContain('000000000002');
  });

  it('shows warning message when getKindNodes fails for k8s labs (AC10)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/terminal/sessions') && method === 'GET') return jsonResponse(200, []);
        if (url.endsWith('/api/env/k8s/nodes')) {
          return jsonResponse(500, { error: { code: 'INTERNAL_ERROR', message: 'kind failed' } });
        }
        if (url.endsWith('/api/terminal/sessions') && method === 'POST') {
          return jsonResponse(201, {
            id: '000000000099',
            env: 'k8s',
            node: 'workstation',
            token: TOKEN,
            createdAt: '2026-12-16T09:00:00.000Z',
          });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    render(<NodeTerminalPanel nodes={['workstation']} env="k8s" started={true} />);
    expect(await screen.findByTestId('kind-nodes-error')).toHaveTextContent(
      'Could not load kind nodes for read-only views.'
    );
  });
});
