import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LabsPage } from '../src/pages/Labs/index.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderLabs() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LabsPage />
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
];

const sampleProgress = {
  version: 1,
  labs: {
    'm0-debug-flow': { passedAt: '2026-12-16T07:00:00.000Z', assisted: false, attempts: 1 },
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LabsPage', () => {
  it('shows loading state while queries are pending', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderLabs();
    expect(screen.getByTestId('page-state-loading')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows empty state when catalog is empty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/labs')) return jsonResponse(200, []);
        if (url.endsWith('/api/progress')) return jsonResponse(200, { version: 1, labs: {} });
        throw new Error(`Unexpected ${url}`);
      })
    );
    renderLabs();
    expect(await screen.findByText('No labs available yet')).toBeInTheDocument();
  });

  it('shows error state and recovers on retry', async () => {
    let fail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/labs')) {
          if (fail) return jsonResponse(503, { error: { code: 'LAB_CATALOG_INVALID', message: 'Bad YAML' } });
          return jsonResponse(200, sampleLabs);
        }
        if (url.endsWith('/api/progress')) return jsonResponse(200, sampleProgress);
        throw new Error(`Unexpected ${url}`);
      })
    );
    renderLabs();
    expect(await screen.findByText('Could not load labs')).toBeInTheDocument();
    expect(screen.getByText('One or more lab files failed validation when the API started.')).toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('lab-card-m0-debug-flow')).toBeInTheDocument();
  });

  it('groups labs by module and filters by kind', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/labs')) return jsonResponse(200, sampleLabs);
        if (url.endsWith('/api/progress')) return jsonResponse(200, sampleProgress);
        throw new Error(`Unexpected ${url}`);
      })
    );
    renderLabs();
    expect(await screen.findByTestId('lab-card-m0-debug-flow')).toBeInTheDocument();
    expect(screen.getByTestId('lab-card-m1-subnet-basics')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Incident' }));
    expect(screen.getByTestId('lab-card-m0-debug-flow')).toBeInTheDocument();
    expect(screen.queryByTestId('lab-card-m1-subnet-basics')).not.toBeInTheDocument();
  });
});
