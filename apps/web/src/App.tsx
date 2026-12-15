import { useQuery } from '@tanstack/react-query';
import { getHealth } from './lib/api.js';

export function App() {
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth, retry: false });

  return (
    <main className="min-h-dvh bg-background text-foreground font-sans px-4 py-8">
      <h1 className="font-display text-3xl font-bold tracking-tight">Net Dojo</h1>
      <section aria-labelledby="api-status" className="mt-6 max-w-prose rounded-lg border border-border bg-card p-4">
        <h2 id="api-status" className="text-lg font-semibold">
          API status
        </h2>
        <div role="status" className="mt-2">
          {health.isPending && <p className="text-muted-foreground">Checking the API…</p>}
          {health.isError && (
            <div>
              <p className="text-danger font-medium">The API is not reachable.</p>
              <p className="text-muted-foreground mt-1">
                Start it with <code className="font-mono">npm run dev</code>, then{' '}
                <button
                  type="button"
                  className="text-link underline underline-offset-2"
                  onClick={() => void health.refetch()}
                >
                  try again
                </button>
                .
              </p>
            </div>
          )}
          {health.isSuccess && <p className="text-success font-medium">Ready · version {health.data.version}</p>}
        </div>
      </section>
    </main>
  );
}
