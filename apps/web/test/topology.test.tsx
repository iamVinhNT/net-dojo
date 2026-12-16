import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TopologyPanel } from '../src/components/topology/index.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderTopology(started = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TopologyPanel labId="m1-subnet" started={started} active={true} />
    </QueryClientProvider>
  );
}

const sampleTopology = {
  declared: {
    nodes: ['client', 'server'],
    links: [{ a: 'client:eth0', b: 'server:eth0' }],
    addresses: {
      'client:eth0': ['10.10.1.10/24'],
      'server:eth0': ['10.10.1.20/24'],
    },
    routes: {
      client: [{ to: 'default', via: '10.10.1.1', dev: 'eth0' }],
    },
  },
  live: [
    {
      node: 'client',
      interfaces: [{ name: 'eth0', up: true, addresses: ['10.10.1.10/24'] }],
      routes: [{ to: 'default', via: '10.10.1.1', dev: 'eth0' }],
    },
    {
      node: 'server',
      interfaces: [{ name: 'eth0', up: false, addresses: [] }],
      routes: [],
    },
  ],
  readAt: '2026-12-16T08:30:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TopologyPanel', () => {
  it('shows empty state when lab is not started', () => {
    renderTopology(false);
    expect(screen.getByTestId('topology-not-started')).toBeInTheDocument();
  });

  it('shows loading and error states', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderTopology(true);
    expect(screen.getByTestId('page-state-loading')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows error state on API failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(409, { error: { code: 'LAB_NOT_STARTED', message: 'Not started' } }))
    );
    renderTopology(true);
    expect(await screen.findByText('Could not load topology')).toBeInTheDocument();
  });

  it('renders SVG diagram with down link dashed, missing address warning, and tables', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, sampleTopology)));
    renderTopology(true);

    const svg = await screen.findByTestId('topology-svg');
    expect(svg).toHaveAttribute('role', 'img');
    expect(svg).toHaveAttribute('aria-label', '2 nodes, 1 link; details in the tables below.');
    // B5: SVG must render at >= 1x scale (minWidth matches viewBox width) so mono text is >= 12px
    expect(svg.style.minWidth).toMatch(/^\d+px$/);
    expect(parseInt(svg.style.minWidth, 10)).toBeGreaterThanOrEqual(500);
    expect(screen.getByTestId('topology-link-veth-0')).toHaveAttribute('data-down', 'true');
    expect(screen.getByTestId('topology-interfaces-table')).toHaveTextContent('expected 10.10.1.20/24, not set');
    expect(screen.getByTestId('topology-routes-table')).toHaveTextContent('10.10.1.1');
  });
});
