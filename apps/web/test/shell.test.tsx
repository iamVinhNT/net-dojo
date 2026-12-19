import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppRoutes } from '../src/routes.js';
import { App } from '../src/App.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockHealthyApi() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/env')) {
        return jsonResponse(200, {
          sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: '2026-12-16T08:00:00.000Z' },
          dind: { state: 'absent', imageTag: null, startedAt: null },
          k8s: { state: 'absent', imageTag: null, startedAt: null },
        });
      }
      if (url.endsWith('/api/labs/m0-debug-flow')) {
        return jsonResponse(200, {
          id: 'm0-debug-flow',
          title: 'Quy trình debug mạng',
          module: 0,
          kind: 'incident',
          level: 1,
          minutes: 15,
          order: 1,
          env: 'sandbox',
          competencies: ['net.0.debug-flow'],
          passed: false,
          assisted: false,
          objectives: ['Debug'],
          lesson: 'Lesson text',
          nodes: ['client'],
          checks: [{ id: 'c1', description: 'Check 1', weight: 1 }],
          attempt: { started: false, hintLevel: 0, solutionShown: false, passed: false },
        });
      }
      if (url.endsWith('/api/labs')) return jsonResponse(200, []);
      if (url.endsWith('/api/progress')) return jsonResponse(200, { version: 1, labs: {} });
      if (url.endsWith('/api/preflight')) return jsonResponse(200, { ok: true, checks: [] });
      if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
      throw new Error(`Unexpected URL ${url}`);
    })
  );
}

// Preload the lazy LabDetailPage chunk so the dynamic import transform never eats into findBy's 1s timeout under load.
beforeAll(async () => {
  await import('../src/pages/LabDetail/index.js');
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.classList.remove('dark', 'light');
});

describe('AppShell and routing', () => {
  it('redirects / to /path and renders sandbox status in sidebar', async () => {
    mockHealthyApi();
    window.history.pushState({}, '', '/');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<App client={client} />);

    expect(await screen.findByTestId('path-page')).toBeInTheDocument();
    const sandboxLinks = await screen.findAllByRole('link', { name: 'Sandbox · Running' });
    expect(sandboxLinks[0]).toHaveAttribute('href', '/environment');
  });

  it('renders /labs/:id LabDetailPage', async () => {
    mockHealthyApi();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/labs/m0-debug-flow']}>
          <Routes>
            <Route path="*" element={<AppRoutes />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('lab-detail-page')).toBeInTheDocument();
    expect(screen.getByText('Quy trình debug mạng')).toBeInTheDocument();
  });

  it('toggles dark/light theme on documentElement', async () => {
    mockHealthyApi();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/labs']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('labs-page')).toBeInTheDocument();
    const toggleBtn = screen.getByRole('button', { name: 'Toggle theme' });
    fireEvent.click(toggleBtn);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    fireEvent.click(toggleBtn);
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });

  it('uses warning dot token when sandbox state is creating (AC9)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/env')) {
          return jsonResponse(200, {
            sandbox: { state: 'creating', imageTag: null, startedAt: null },
            dind: { state: 'absent', imageTag: null, startedAt: null },
            k8s: { state: 'absent', imageTag: null, startedAt: null },
          });
        }
        if (url.endsWith('/api/labs')) return jsonResponse(200, []);
        if (url.endsWith('/api/progress')) return jsonResponse(200, { version: 1, labs: {} });
        if (url.endsWith('/api/preflight')) return jsonResponse(200, { ok: true, checks: [] });
        if (url.endsWith('/api/exam/session')) return jsonResponse(200, { session: null, starting: null });
        throw new Error(`Unexpected URL ${url}`);
      })
    );
    window.history.pushState({}, '', '/');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<App client={client} />);

    const links = await screen.findAllByRole('link', { name: 'Sandbox · Creating' });
    const dot = links[0]!.querySelector('span[aria-hidden="true"]');
    expect(dot?.className).toContain('text-warning');
  });
});
