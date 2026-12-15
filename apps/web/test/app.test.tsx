import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from '../src/App.js';

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('shows a loading state, then the API version', async () => {
    let resolve!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (resolve = r))));
    renderApp();
    expect(screen.getByText('Checking the API…')).toBeInTheDocument();
    resolve(jsonResponse(200, { ok: true, version: '0.1.0' }));
    expect(await screen.findByText('Ready · version 0.1.0')).toBeInTheDocument();
  });

  it('shows an error with a retry when the API answers with an error', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(403, { error: { code: 'FORBIDDEN_HOST', message: 'Forbidden' } }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true, version: '0.1.0' }));
    vi.stubGlobal('fetch', fetchMock);
    renderApp();
    expect(await screen.findByText('The API is not reachable.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'try again' }));
    expect(await screen.findByText('Ready · version 0.1.0')).toBeInTheDocument();
  });

  it('shows the error state when the network fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    renderApp();
    expect(await screen.findByText('The API is not reachable.')).toBeInTheDocument();
  });
});
