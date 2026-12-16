import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  competencies: ['net.2.ns'],
  passed: false,
  objectives: ['Tạo cặp veth nối hai namespace'],
  lesson: '## Thực hành\n\nDùng `ip link add`.',
  sysAdmin: true,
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

  it('renders sysAdmin note and check results distinguishing infra error from learner failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, sampleDetail)));
    renderLabDetail();

    expect(await screen.findByTestId('lab-sysadmin-note')).toBeInTheDocument();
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
});
