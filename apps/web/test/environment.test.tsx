import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EnvironmentPage } from '../src/pages/Environment/index.js';

class MockEventSource {
  static instances: MockEventSource[] = [];
  readonly url: string;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  emitMessage(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
  }

  emitError() {
    this.onerror?.();
  }

  close() {
    this.closed = true;
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderEnvironment() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <EnvironmentPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const okPreflight = {
  ok: true,
  checks: [
    { code: 'DOCKER_UNAVAILABLE', ok: true, severity: 'error', message: 'Docker is running and you may use it.' },
    { code: 'CGROUP_V1', ok: true, severity: 'error', message: 'The host uses cgroup v2.' },
  ],
};

const runningEnv = {
  sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: '2026-12-16T08:00:00.000Z' },
  dind: { state: 'absent', imageTag: null, startedAt: null },
  k8s: { state: 'absent', imageTag: null, startedAt: null },
};

const absentEnv = {
  sandbox: { state: 'absent', imageTag: null, startedAt: null },
  dind: { state: 'absent', imageTag: null, startedAt: null },
  k8s: { state: 'absent', imageTag: null, startedAt: null },
};

afterEach(() => {
  MockEventSource.instances = [];
  vi.unstubAllGlobals();
});

describe('EnvironmentPage', () => {
  it('shows loading state while queries are pending', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderEnvironment();
    const loadingRegions = screen.getAllByTestId('page-state-loading');
    expect(loadingRegions.length).toBeGreaterThanOrEqual(2);
    expect(loadingRegions[0]).toHaveAttribute('aria-busy', 'true');
  });

  it('shows empty state when sandbox is absent and folds passing preflight checks', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/env')) return jsonResponse(200, absentEnv);
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderEnvironment();
    expect(await screen.findByText('All 2 checks passed')).toBeInTheDocument();
    expect(await screen.findByText('Sandbox not created')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Labs' })).toHaveAttribute('href', '/labs');
  });

  it('shows actionable error state when API fails and allows retry', async () => {
    let failEnv = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) {
          return jsonResponse(500, { error: { code: 'INTERNAL_ERROR', message: 'Preflight failed' } });
        }
        if (url.endsWith('/api/env')) {
          if (failEnv) {
            throw new TypeError('Failed to fetch');
          }
          return jsonResponse(200, runningEnv);
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderEnvironment();
    expect(await screen.findByText('Could not run environment checks')).toBeInTheDocument();
    expect(await screen.findByText('Could not load sandbox status')).toBeInTheDocument();
    expect(screen.getByText('The request failed.')).toBeInTheDocument();
    expect(screen.getByText('The Net Dojo API is not answering.')).toBeInTheDocument();
    expect(screen.getByText(/Start it with/)).toHaveTextContent('Start it with npm run dev, then retry.');

    failEnv = false;
    const retryButtons = screen.getAllByRole('button', { name: 'Retry' });
    fireEvent.click(retryButtons[1]!);
    expect(await screen.findByTestId('sandbox-card')).toBeInTheDocument();
  });

  it('opens confirm dialog naming container and network, handles 409 LAB_BUSY, and deletes on confirm', async () => {
    let busy = true;
    let deleted = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
      if (url.endsWith('/api/env') && method === 'GET') {
        return jsonResponse(200, deleted ? absentEnv : runningEnv);
      }
      if (url.endsWith('/api/env/sandbox') && method === 'DELETE') {
        if (busy) {
          return jsonResponse(409, { error: { code: 'LAB_BUSY', message: 'Lab operation in progress' } });
        }
        deleted = true;
        return jsonResponse(200, { ok: true, env: 'sandbox' });
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderEnvironment();
    const deleteBtn = await screen.findByTestId('delete-sandbox-button');
    fireEvent.click(deleteBtn);

    const dialog = await screen.findByTestId('delete-sandbox-dialog');
    expect(dialog).toHaveTextContent('net-dojo-sandbox');
    expect(dialog).toHaveTextContent('net-dojo-net');

    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    expect(await screen.findByTestId('confirm-dialog-error')).toHaveTextContent(
      'A lab operation is currently running on the sandbox.'
    );
    expect(screen.getByTestId('confirm-dialog-error')).toHaveTextContent(
      'Wait for the active Start, Check, or Reset to finish, then try again.'
    );

    busy = false;
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => {
      expect(screen.queryByTestId('delete-sandbox-dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('Sandbox not created')).toBeInTheDocument();
  });

  it('shows create-cluster-error when retrying Create cluster from k8s error state fails with 503 TOOL_CHECKSUM_MISMATCH', async () => {
    const k8sErrorEnv = {
      sandbox: { state: 'absent', imageTag: null, startedAt: null },
      dind: { state: 'absent', imageTag: null, startedAt: null },
      k8s: { state: 'error', imageTag: null, startedAt: null, error: 'Previous cluster create failed' },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/env') && method === 'GET') return jsonResponse(200, k8sErrorEnv);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith('/api/env/k8s') && method === 'POST') {
          return jsonResponse(503, {
            error: { code: 'TOOL_CHECKSUM_MISMATCH', message: 'kind sha256 mismatch' },
          });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    renderEnvironment();
    const createBtn = await screen.findByTestId('create-cluster-button');
    fireEvent.click(createBtn);

    const errAlert = await screen.findByTestId('create-cluster-error');
    expect(errAlert).toHaveAttribute('role', 'alert');
    expect(errAlert).toHaveTextContent('A pinned tool binary failed its sha256 checksum check.');
    expect(errAlert.querySelector('code')).toHaveTextContent('.data/bin/');
  });

  it('shows creating state and attaches EventSource, closing it on unmount', async () => {
    const jobId = '22222222-2222-4222-8222-222222222222';
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: { state: 'creating', imageTag: null, startedAt: null, jobId },
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    const view = renderEnvironment();
    expect(await screen.findByTestId('k8s-status-badge')).toHaveTextContent('Creating');
    expect(await screen.findByTestId('cluster-progress-panel')).toBeInTheDocument();
    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0]!.url).toBe(`/api/jobs/${jobId}/events`);
    expect(MockEventSource.instances[0]!.closed).toBe(false);

    view.unmount();
    expect(MockEventSource.instances[0]!.closed).toBe(true);
  });

  it('attaches to running job on 409 JOB_RUNNING, handles SSE error event + Retry, and handles dropped stream + Reconnect', async () => {
    const jobId = '33333333-3333-4333-8333-333333333333';
    let postCall = 0;
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith('/api/env') && method === 'GET') return jsonResponse(200, absentEnv);
        if (url.endsWith('/api/env/k8s') && method === 'POST') {
          postCall += 1;
          if (postCall === 1) {
            return jsonResponse(409, {
              error: { code: 'JOB_RUNNING', message: 'Job already running', jobId },
            });
          }
          return jsonResponse(503, {
            error: { code: 'DOCKER_UNAVAILABLE', message: 'Docker down' },
          });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    renderEnvironment();
    fireEvent.click(await screen.findByTestId('create-cluster-button'));

    expect(await screen.findByTestId('cluster-progress-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('create-cluster-error')).not.toBeInTheDocument();
    expect(MockEventSource.instances).toHaveLength(1);

    // Dropped stream -> shows Reconnect banner (not "Operation failed") and reattaches by jobId
    act(() => {
      MockEventSource.instances[0]!.emitError();
    });
    expect(await screen.findByTestId('job-disconnected-banner')).toHaveTextContent(
      'Connection to the job stream was lost.'
    );
    expect(screen.queryByTestId('job-failed-banner')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('reconnect-job-button'));
    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1]!.url).toBe(`/api/jobs/${jobId}/events`);

    // SSE error event -> shows job-failed-banner with text Retry button -> Retry triggers POST and shows create-cluster-error
    act(() => {
      MockEventSource.instances[1]!.emitMessage({
        jobId,
        seq: 1,
        kind: 'error',
        text: 'kind create failed',
      });
    });
    const failedBanner = await screen.findByTestId('job-failed-banner');
    expect(failedBanner).toHaveTextContent('Operation failed: kind create failed');
    const retryBtn = screen.getByTestId('retry-job-button');
    expect(retryBtn).toHaveTextContent('Retry');

    fireEvent.click(retryBtn);
    const errAlert = await screen.findByTestId('create-cluster-error');
    expect(errAlert).toHaveTextContent('Docker is not reachable or not running.');
  });
});
