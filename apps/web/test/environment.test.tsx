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
    const createdAt = new Date(Date.now() - 125_000).toISOString();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith(`/api/jobs/${jobId}`)) {
          return jsonResponse(200, {
            id: jobId,
            kind: 'k8s-create',
            label: 'Create Kubernetes cluster',
            state: 'running',
            createdAt,
          });
        }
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
    // Heading omits raw job id
    expect(screen.getByTestId('job-progress-heading')).toHaveTextContent('Creating Kubernetes cluster');
    expect(screen.getByTestId('job-progress-heading')).not.toHaveTextContent(jobId);
    // Log is aria-live="off", status line is polite live region
    expect(screen.getByTestId('job-events-stream')).toHaveAttribute('aria-live', 'off');
    expect(screen.getByTestId('job-status-text')).toHaveAttribute('aria-live', 'polite');
    // Timer hydrated from job.createdAt (~02:05)
    expect(await screen.findByText(/02:0[4-9]/)).toBeInTheDocument();
    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0]!.url).toBe(`/api/jobs/${jobId}/events`);
    expect(MockEventSource.instances[0]!.closed).toBe(false);

    // Complete -> heading updates, single Dismiss IconButton (44px under 640px), no duplicate Done button
    act(() => {
      MockEventSource.instances[0]!.emitMessage({ jobId, seq: 1, kind: 'done', text: 'ready' });
    });
    expect(await screen.findByTestId('job-progress-heading')).toHaveTextContent('Kubernetes cluster created');
    expect(screen.getByTestId('job-progress-heading')).not.toHaveTextContent('Creating');
    const dismissBtn = screen.getByTestId('dismiss-progress-button');
    expect(dismissBtn).toHaveAccessibleName('Dismiss');
    expect(dismissBtn.className).toContain('max-sm:size-11');
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument();

    view.unmount();
    expect(MockEventSource.instances[0]!.closed).toBe(true);
  });

  it('shows progress on dind creating and keeps section headings distinct from card titles (AC9)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: null },
            dind: { state: 'creating', imageTag: 'docker:29-dind', startedAt: null },
            k8s: { state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: null },
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderEnvironment();
    expect(await screen.findByTestId('dind-creating-progress')).toBeInTheDocument();
    expect(screen.getByTestId('dind-status-badge')).toHaveTextContent('Creating');
    expect(screen.getByTestId('delete-dind-button')).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Delete dind (locked)' })).toHaveTextContent(
      'Disabled while the environment is being created.'
    );
    expect(screen.getByTestId('delete-sandbox-button')).not.toBeDisabled();
    expect(screen.getByTestId('sandbox-card')).toHaveTextContent('net-dojo-sandbox');
    expect(screen.getByTestId('dind-card')).toHaveTextContent('net-dojo-dind');
    expect(screen.getByTestId('k8s-card')).toHaveTextContent('net-dojo-k8s');
  });

  it('disables Delete sandbox button while sandbox is creating', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'creating', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: { state: 'absent', imageTag: null, startedAt: null },
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderEnvironment();
    expect(await screen.findByTestId('delete-sandbox-button')).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Delete sandbox (locked)' })).toHaveTextContent(
      'Disabled while the environment is being created.'
    );
  });

  it('invalidates env query when startJobTracking fetches an already-finished job', async () => {
    const jobId = '55555555-5555-4555-8555-555555555555';
    let envCalls = 0;
    let jobFinished = false;
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith(`/api/jobs/${jobId}`)) {
          jobFinished = true;
          return jsonResponse(200, {
            id: jobId,
            kind: 'k8s-create',
            label: 'Create Kubernetes cluster',
            state: 'succeeded',
            createdAt: new Date(Date.now() - 5000).toISOString(),
            completedAt: new Date().toISOString(),
          });
        }
        if (url.endsWith('/api/env')) {
          envCalls += 1;
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: jobFinished
              ? { state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: null }
              : { state: 'creating', imageTag: null, startedAt: null, jobId },
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderEnvironment();
    expect(await screen.findByTestId('job-progress-heading')).toHaveTextContent('Kubernetes cluster created');
    await waitFor(() => expect(envCalls).toBeGreaterThanOrEqual(2));
    expect(await screen.findByTestId('k8s-status-badge')).toHaveTextContent('Running');
  });

  it('does not re-attach a dismissed job while env is stale and moves focus to the card action', async () => {
    const jobId = '66666666-6666-4666-8666-666666666666';
    let envState: 'creating' | 'error' = 'creating';
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith(`/api/jobs/${jobId}`)) {
          return jsonResponse(200, {
            id: jobId,
            kind: 'k8s-create',
            label: 'Create Kubernetes cluster',
            state: 'running',
            createdAt: new Date().toISOString(),
          });
        }
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s:
              envState === 'creating'
                ? { state: 'creating', imageTag: null, startedAt: null, jobId }
                : { state: 'error', imageTag: null, startedAt: null, jobId, error: 'failed' },
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderEnvironment();
    expect(await screen.findByTestId('cluster-progress-panel')).toBeInTheDocument();

    // Emit SSE error while env response switches to error; dismiss must move focus to Create cluster button.
    envState = 'error';
    act(() => {
      MockEventSource.instances[0]!.emitMessage({ jobId, seq: 1, kind: 'error', text: 'failed' });
    });
    const dismissBtn = await screen.findByTestId('dismiss-progress-button');
    const createBtn = await screen.findByTestId('create-cluster-button');
    fireEvent.click(dismissBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('cluster-progress-panel')).not.toBeInTheDocument();
      expect(createBtn).toHaveFocus();
    });
  });

  it('keeps dismissed job closed even when stale env still reports creating with the same jobId', async () => {
    const jobId = '77777777-7777-4777-8777-777777777777';
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith(`/api/jobs/${jobId}`)) {
          return jsonResponse(200, {
            id: jobId,
            kind: 'k8s-create',
            label: 'Create Kubernetes cluster',
            state: 'running',
            createdAt: new Date().toISOString(),
          });
        }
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

    renderEnvironment();
    expect(await screen.findByTestId('cluster-progress-panel')).toBeInTheDocument();

    act(() => {
      MockEventSource.instances[0]!.emitError();
    });
    fireEvent.click(await screen.findByTestId('dismiss-progress-button'));

    await waitFor(() => {
      expect(screen.queryByTestId('cluster-progress-panel')).not.toBeInTheDocument();
      const heading = screen.getByTestId('k8s-card-heading');
      expect(heading).toHaveFocus();
      expect(heading).toHaveAttribute('role', 'heading');
      expect(heading).toHaveAttribute('aria-level', '3');
      expect(heading.className).not.toContain('outline-none');
    });
    // EventSource must only have been opened once (no immediate re-attach on stale env).
    expect(MockEventSource.instances).toHaveLength(1);
  });

  it('moves focus to empty-state Create cluster button when dismissing a failed job with k8s absent', async () => {
    const jobId = '88888888-8888-4888-8888-888888888888';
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
          return jsonResponse(202, { jobId });
        }
        if (url.endsWith(`/api/jobs/${jobId}`) && method === 'GET') {
          return jsonResponse(200, {
            id: jobId,
            kind: 'k8s-create',
            label: 'Create Kubernetes cluster',
            state: 'running',
            createdAt: new Date().toISOString(),
          });
        }
        throw new Error(`Unexpected ${method} ${url}`);
      })
    );

    renderEnvironment();
    fireEvent.click(await screen.findByTestId('create-cluster-button'));
    expect(await screen.findByTestId('cluster-progress-panel')).toBeInTheDocument();

    act(() => {
      MockEventSource.instances[0]!.emitMessage({ jobId, seq: 1, kind: 'error', text: 'failed' });
    });
    fireEvent.click(await screen.findByTestId('dismiss-progress-button'));

    await waitFor(() => {
      expect(screen.queryByTestId('cluster-progress-panel')).not.toBeInTheDocument();
      expect(screen.getByTestId('create-cluster-button')).toHaveFocus();
    });
  });

  it('attaches to running job on 409 JOB_RUNNING, handles SSE error event + Retry, and handles dropped stream + Reconnect', async () => {
    const jobId = '33333333-3333-4333-8333-333333333333';
    let postCall = 0;
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith('/api/env') && method === 'GET') return jsonResponse(200, absentEnv);
        if (url.endsWith(`/api/jobs/${jobId}`) && method === 'GET') {
          return jsonResponse(200, {
            id: jobId,
            kind: 'k8s-create',
            label: 'Create Kubernetes cluster',
            state: 'running',
            createdAt: new Date().toISOString(),
          });
        }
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

    // Dropped stream -> badge must NOT stay "Creating", shows Reconnect banner (not "Operation failed") and reattaches by jobId
    act(() => {
      MockEventSource.instances[0]!.emitError();
    });
    expect(await screen.findByTestId('job-disconnected-banner')).toHaveTextContent(
      'Connection to the job stream was lost.'
    );
    expect(screen.getByTestId('k8s-status-badge')).toHaveTextContent('Disconnected');
    expect(screen.queryByTestId('job-failed-banner')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('reconnect-job-button'));
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(2));
    expect(MockEventSource.instances[1]!.url).toBe(`/api/jobs/${jobId}/events`);

    // SSE error event -> heading updates to failed, shows job-failed-banner with text Retry button -> Retry triggers POST and scrolls alert into view
    act(() => {
      MockEventSource.instances[1]!.emitMessage({
        jobId,
        seq: 1,
        kind: 'error',
        text: 'kind create failed',
      });
    });
    expect(await screen.findByTestId('job-progress-heading')).toHaveTextContent('Kubernetes cluster creation failed');
    const failedBanner = await screen.findByTestId('job-failed-banner');
    expect(failedBanner).toHaveTextContent('Operation failed: kind create failed');
    const retryBtn = screen.getByTestId('retry-job-button');
    expect(retryBtn).toHaveTextContent('Retry');

    fireEvent.click(retryBtn);
    const errAlert = await screen.findByTestId('create-cluster-error');
    expect(errAlert).toHaveTextContent('Docker is not reachable or not running.');
    expect(scrollSpy).toHaveBeenCalled();
  });

  it('refetches env and clears panel when Reconnect finds the job is gone (404) (AC9)', async () => {
    const jobId = '44444444-4444-4444-8444-444444444444';
    let envCalls = 0;
    let jobMissing = false;
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) return jsonResponse(200, okPreflight);
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        if (url.endsWith(`/api/jobs/${jobId}`)) {
          if (jobMissing) {
            return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Job not found' } });
          }
          return jsonResponse(200, {
            id: jobId,
            kind: 'k8s-create',
            label: 'Create Kubernetes cluster',
            state: 'running',
            createdAt: new Date().toISOString(),
          });
        }
        if (url.endsWith('/api/env')) {
          envCalls += 1;
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: jobMissing
              ? { state: 'absent', imageTag: null, startedAt: null }
              : { state: 'creating', imageTag: null, startedAt: null, jobId },
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderEnvironment();
    expect(await screen.findByTestId('cluster-progress-panel')).toBeInTheDocument();
    const beforeEnvCalls = envCalls;

    jobMissing = true;
    act(() => {
      MockEventSource.instances[0]!.emitError();
    });
    fireEvent.click(await screen.findByTestId('reconnect-job-button'));

    await waitFor(() => {
      expect(screen.queryByTestId('cluster-progress-panel')).not.toBeInTheDocument();
    });
    expect(envCalls).toBeGreaterThan(beforeEnvCalls);
    expect(await screen.findByText('Kubernetes cluster not created')).toBeInTheDocument();
  });
});
