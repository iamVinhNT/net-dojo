import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PathPage } from '../src/pages/Path/index.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderPath() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PathPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const sampleLabs = [
  {
    id: 'm0-debug-flow',
    title: 'Quy trình debug mạng',
    module: 0,
    kind: 'incident',
    level: 1,
    minutes: 15,
    order: 1,
    env: 'sandbox',
    competencies: ['net.0.debug-flow'],
    passed: true,
    assisted: false,
  },
  {
    id: 'm1-subnet-basics',
    title: 'Chia subnet IPv4',
    module: 1,
    kind: 'guided',
    level: 1,
    minutes: 20,
    order: 1,
    env: 'sandbox',
    competencies: ['net.1.subnet'],
    passed: false,
    assisted: false,
  },
  {
    id: 'm1-arp-gateway',
    title: 'ARP và default gateway',
    module: 1,
    kind: 'drill',
    level: 2,
    minutes: 20,
    order: 2,
    env: 'sandbox',
    competencies: ['net.1.arp'],
    passed: false,
    assisted: false,
  },
];

const sampleProgress = {
  version: 1,
  labs: {
    'm0-debug-flow': {
      passedAt: '2026-12-16T07:00:00.000Z',
      assisted: false,
      attempts: 1,
    },
    'm1-subnet-basics': {
      assisted: false,
      attempts: 1,
    },
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PathPage', () => {
  it('shows loading state while labs and progress load', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderPath();
    const loading = screen.getByTestId('page-state-loading');
    expect(loading).toHaveAttribute('aria-busy', 'true');
  });

  it('shows empty state when catalog has no labs and renders all 13 modules', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/labs')) return jsonResponse(200, []);
        if (url.endsWith('/api/progress')) return jsonResponse(200, { version: 1, labs: {} });
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderPath();
    expect(await screen.findByText('No labs available yet')).toBeInTheDocument();
    const emptyState = screen.getByTestId('page-state-empty');
    expect(emptyState).toHaveTextContent(
      'No labs were returned by the API. Labs ship with the app; run npm run labs:validate or check the API log, then retry.'
    );
    expect(emptyState.textContent).not.toContain('`');
    for (let i = 0; i <= 12; i++) {
      expect(screen.getByTestId(`path-module-${i}`)).toBeInTheDocument();
      expect(screen.getByTestId(`path-module-${i}-count`)).toHaveTextContent('Labs coming in a later release');
    }
  });

  it('shows actionable error state when progress fails and recovers on retry', async () => {
    let fail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/labs')) return jsonResponse(200, sampleLabs);
        if (url.endsWith('/api/progress')) {
          if (fail) {
            return jsonResponse(500, { error: { code: 'PROGRESS_STATE_UNREADABLE', message: 'Corrupt file' } });
          }
          return jsonResponse(200, sampleProgress);
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderPath();
    expect(await screen.findByText('Could not load your learning path')).toBeInTheDocument();
    expect(screen.getByText('Your saved progress file could not be read.')).toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('next-lab-card')).toBeInTheDocument();
  });

  it('computes per-module counts and next lab from catalog and progress', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/labs')) return jsonResponse(200, sampleLabs);
        if (url.endsWith('/api/progress')) return jsonResponse(200, sampleProgress);
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    renderPath();
    const nextCard = await screen.findByTestId('next-lab-card');
    expect(nextCard).toHaveTextContent('Next lab: Chia subnet IPv4');
    expect(screen.getByTestId('open-next-lab-button')).toHaveAttribute('href', '/labs/m1-subnet-basics');

    expect(screen.getByTestId('path-module-0-count')).toHaveTextContent('1 of 1 lab passed');
    expect(screen.getByTestId('path-module-1-count')).toHaveTextContent('0 of 2 labs passed');
    expect(screen.getByTestId('path-module-2-count')).toHaveTextContent('Labs coming in a later release');
  });
});
