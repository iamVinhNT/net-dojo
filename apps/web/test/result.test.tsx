import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ResultPage } from '../src/pages/Result/index.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ResultPage (AC24)', () => {
  it('renders full incident title in the title attribute on truncated incident rows', async () => {
    const longTitle =
      'Sự cố định tuyến rất dài giữa nhiều phân đoạn mạng nội bộ qua gateway và NAT';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/exam/results')) {
          return jsonResponse(200, {
            results: [
              {
                mock: 'net-mock-1',
                startedAt: '2026-12-17T08:00:00.000Z',
                finishedAt: '2026-12-17T08:30:00.000Z',
                reason: 'submit',
                passPercent: 70,
                score: 100,
                pass: true,
                incidents: [
                  {
                    slot: 1,
                    lab: 'm3-nat-incident',
                    title: longTitle,
                    module: 3,
                    weight: 1,
                    score: 100,
                    passed: true,
                    checks: [
                      {
                        id: 'c1',
                        description: 'Reachable',
                        passed: true,
                        weight: 1,
                        message: 'OK',
                      },
                    ],
                  },
                ],
              },
            ],
          });
        }
        if (url.endsWith('/api/exam/mocks')) {
          return jsonResponse(200, []);
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/exam/results/1']}>
          <Routes>
            <Route path="/exam/results/:n" element={<ResultPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const titleEl = await screen.findByText(longTitle);
    expect(titleEl).toHaveAttribute('title', longTitle);
  });
});
