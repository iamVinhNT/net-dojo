import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LabDetailPage } from '../src/pages/LabDetail/index.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderLabDetail(labId = 'm2-ns-veth') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/labs/${labId}`]}>
        <Routes>
          <Route path="/labs/:id" element={<LabDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const sampleDetail = {
  id: 'm2-ns-veth',
  title: 'Tạo namespace và veth',
  module: 2,
  kind: 'guided',
  level: 2,
  minutes: 20,
  order: 1,
  env: 'sandbox',
  competencies: ['net.2.ns'],
  passed: false,
  assisted: false,
  objectives: ['Tạo cặp veth nối hai namespace'],
  lesson: '## Thực hành\n\nDùng `ip link add`.',
  nodes: ['client', 'server'],
  checks: [
    { id: 'c-link', description: 'Interface eth0 is up', weight: 1 },
    { id: 'c-ping', description: 'Client reaches server', weight: 1 },
    { id: 'c-infra', description: 'DNS check', weight: 1 },
  ],
  attempt: {
    started: false,
    hintLevel: 0,
    solutionShown: false,
    passed: false,
    lastResult: [
      { id: 'c-link', passed: true, weight: 1, message: 'OK' },
      { id: 'c-ping', passed: false, weight: 1, message: 'Packet loss 100%' },
      { id: 'c-infra', passed: false, weight: 1, message: 'timeout', error: true },
    ],
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LabDetailPage', () => {
  it('shows loading state while fetching lab detail', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderLabDetail();
    expect(screen.getByTestId('page-state-loading')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows actionable error state when lab fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(404, { error: { code: 'LAB_NOT_FOUND', message: 'Not found' } }))
    );
    renderLabDetail('missing-lab');
    expect(await screen.findByText('Could not load this lab')).toBeInTheDocument();
    expect(screen.getByText('This lab does not exist in the catalog.')).toBeInTheDocument();
  });

  it('renders check results distinguishing infra error from learner failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, sampleDetail)));
    renderLabDetail();

    expect(await screen.findByTestId('lab-toolbar-wrapper')).toBeInTheDocument();
    // B4: toolbar wrapper is in-flow below 1024px (lg:sticky lg:top-0) and has solid bg-background (no /95)
    const wrapper = screen.getByTestId('lab-toolbar-wrapper');
    expect(wrapper.className).toContain('lg:sticky');
    expect(wrapper.className).not.toMatch(/(?:^|\s)sticky(?:\s|$)/);
    expect(wrapper.className).toContain('bg-background');
    const toolbar = screen.getByTestId('lab-toolbar');
    expect(toolbar.className).not.toContain('bg-background/95');
    // B6: always-mounted status region near toolbar
    expect(screen.getByTestId('lab-check-live-status')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('lab-check-live-status')).toHaveTextContent('1 check could not run');
    expect(screen.getByTestId('check-results-summary')).toHaveTextContent('1 of 3 checks passed');
    expect(screen.getByTestId('check-result-c-ping')).toHaveTextContent('Packet loss 100%');
    expect(screen.getByTestId('check-result-c-infra')).toHaveTextContent(
      'Could not run this check: the sandbox is not answering.'
    );
  });

  it('shows durable Passed / Completed with help badge from lab summary even when attempt.passed is false (AC9)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(200, {
          ...sampleDetail,
          passed: true,
          assisted: false,
          attempt: { ...sampleDetail.attempt, started: true, passed: false, hintLevel: 1 },
        })
      )
    );
    renderLabDetail();
    expect(await screen.findByText('Passed')).toBeInTheDocument();
  });

  it('shows Completed with help badge from durable lab.assisted when attempt.passed is false (AC9)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(200, {
          ...sampleDetail,
          passed: true,
          assisted: true,
          attempt: { ...sampleDetail.attempt, started: false, passed: false, hintLevel: 0, solutionShown: false },
        })
      )
    );
    renderLabDetail();
    expect(await screen.findByText('Completed with help')).toBeInTheDocument();
  });

  it('shows warning when Check returns progressSaved: false (AC6)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/check')) {
          return jsonResponse(200, {
            allPassed: true,
            checks: [{ id: 'c-link', passed: true, weight: 1, message: 'OK' }],
            attempt: { ...sampleDetail.attempt, started: true, passed: true },
            progressSaved: false,
          });
        }
        return jsonResponse(200, {
          ...sampleDetail,
          attempt: { ...sampleDetail.attempt, started: true },
        });
      })
    );
    renderLabDetail();
    const checkBtn = await screen.findByTestId('lab-check-button');
    fireEvent.click(checkBtn);
    expect(await screen.findByTestId('lab-progress-save-warning')).toBeInTheDocument();
  });

  it('shows sandbox-specific Restart and Reset dialogs for sandbox labs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(200, {
          ...sampleDetail,
          attempt: { ...sampleDetail.attempt, started: true },
        })
      )
    );
    renderLabDetail();

    fireEvent.click(await screen.findByTestId('lab-start-button'));
    const startDialog = await screen.findByTestId('lab-start-dialog');
    expect(startDialog).toHaveTextContent('net-dojo-sandbox');
    expect(startDialog).toHaveTextContent('Open terminal sessions close');
    expect(startDialog).toHaveTextContent('Your passed status, hints, and attempt history');
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));

    fireEvent.click(await screen.findByTestId('lab-reset-button'));
    const resetDialog = await screen.findByTestId('lab-reset-dialog');
    expect(resetDialog).toHaveTextContent('net-dojo-sandbox');
    expect(resetDialog).toHaveTextContent('Open terminal sessions close');
    expect(resetDialog).toHaveTextContent('Your passed status, hints, and attempt history');
    expect(resetDialog).toHaveTextContent('client, server');
  });

  it('shows dind-specific Restart and Reset dialogs for module 11 labs and hides Topology tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'running', imageTag: 'docker:29-dind', startedAt: null },
            k8s: { state: 'absent', imageTag: null, startedAt: null },
          });
        }
        return jsonResponse(200, {
          ...sampleDetail,
          id: 'docker-bridge-ports',
          module: 11,
          env: 'dind',
          nodes: [],
          attempt: { ...sampleDetail.attempt, started: true },
        });
      })
    );
    renderLabDetail('docker-bridge-ports');

    fireEvent.click(await screen.findByTestId('lab-start-button'));
    expect(screen.queryByTestId('tab-topology')).not.toBeInTheDocument();
    const startDialog = await screen.findByTestId('lab-start-dialog');
    expect(startDialog).toHaveTextContent('net-dojo-dind');
    expect(startDialog).toHaveTextContent('Open terminal sessions close');
    expect(startDialog).toHaveTextContent('net-dojo-dind-cache');
    expect(startDialog).toHaveTextContent('Your passed status, hints, and attempt history');
    expect(startDialog).not.toHaveTextContent('net-dojo-sandbox');
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));

    fireEvent.click(await screen.findByTestId('lab-reset-button'));
    const resetDialog = await screen.findByTestId('lab-reset-dialog');
    expect(resetDialog).toHaveTextContent('net-dojo-dind');
    expect(resetDialog).toHaveTextContent('net-dojo-dind-cache');
    expect(resetDialog).toHaveTextContent('Open terminal sessions stay open');
    expect(resetDialog).toHaveTextContent('Your passed status, hints, and attempt history');
    expect(resetDialog).not.toHaveTextContent('net-dojo-sandbox');
    expect(resetDialog).not.toHaveTextContent('Open terminal sessions close');
  });

  it('shows k8s-specific Restart and Reset dialogs for module 12 labs and hides Topology tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: { state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: null },
          });
        }
        return jsonResponse(200, {
          ...sampleDetail,
          id: 'service-kube-proxy',
          module: 12,
          env: 'k8s',
          nodes: [],
          attempt: { ...sampleDetail.attempt, started: true },
        });
      })
    );
    renderLabDetail('service-kube-proxy');

    fireEvent.click(await screen.findByTestId('lab-start-button'));
    expect(screen.queryByTestId('tab-topology')).not.toBeInTheDocument();
    const startDialog = await screen.findByTestId('lab-start-dialog');
    expect(startDialog).toHaveTextContent('lab-*');
    expect(startDialog).toHaveTextContent('Open terminal sessions close');
    expect(startDialog).toHaveTextContent('net-dojo-k8s');
    expect(startDialog).toHaveTextContent('Your passed status, hints, and attempt history');
    expect(startDialog).not.toHaveTextContent('net-dojo-sandbox');
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));

    fireEvent.click(await screen.findByTestId('lab-reset-button'));
    const resetDialog = await screen.findByTestId('lab-reset-dialog');
    expect(resetDialog).toHaveTextContent('lab-*');
    expect(resetDialog).toHaveTextContent('net-dojo-k8s');
    expect(resetDialog).toHaveTextContent('Open terminal sessions stay open');
    expect(resetDialog).toHaveTextContent('Your passed status, hints, and attempt history');
    expect(resetDialog).not.toHaveTextContent('net-dojo-sandbox');
    expect(resetDialog).not.toHaveTextContent('Open terminal sessions close');
  });

  it('shows Start confirm dialog for a not-started k8s lab when cluster is running (AC10)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: { state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: null },
          });
        }
        return jsonResponse(200, {
          ...sampleDetail,
          id: 'service-kube-proxy',
          module: 12,
          env: 'k8s',
          nodes: ['workstation'],
          attempt: { ...sampleDetail.attempt, started: false },
        });
      })
    );
    renderLabDetail('service-kube-proxy');

    fireEvent.click(await screen.findByTestId('lab-start-button'));
    const startDialog = await screen.findByTestId('lab-start-dialog');
    expect(startDialog).toHaveTextContent('Open terminal sessions close');
    expect(startDialog).toHaveTextContent('net-dojo-k8s');
  });

  it.each([
    ['creating', 'Kubernetes cluster is being created. Check progress on Environment.'],
    ['error', 'Kubernetes cluster is in an error state. Check Environment first.'],
    ['absent', 'Kubernetes cluster is not running. Create it on Environment first.'],
  ] as const)('live status for k8s follows k8s.state=%s (AC10)', async (state, expectedText) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: { state, imageTag: null, startedAt: null },
          });
        }
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        return jsonResponse(200, {
          ...sampleDetail,
          id: 'service-kube-proxy',
          module: 12,
          env: 'k8s',
          nodes: ['workstation'],
          attempt: { ...sampleDetail.attempt, started: false },
        });
      })
    );
    renderLabDetail('service-kube-proxy');

    expect(await screen.findByTestId('lab-check-live-status')).toHaveTextContent(expectedText);
  });

  it('uses lab.env from API instead of inferring from module number (AC10)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'absent', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: { state: 'absent', imageTag: null, startedAt: null },
          });
        }
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        return jsonResponse(200, {
          ...sampleDetail,
          module: 3,
          env: 'k8s',
          nodes: ['workstation'],
          attempt: { ...sampleDetail.attempt, started: false },
        });
      })
    );
    renderLabDetail();

    expect(await screen.findByTestId('lab-check-live-status')).toHaveTextContent(
      'Kubernetes cluster is not running. Create it on Environment first.'
    );
    expect(screen.queryByTestId('tab-topology')).not.toBeInTheDocument();
  });
});
