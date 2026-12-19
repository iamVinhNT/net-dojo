import { defineConfig, devices } from '@playwright/test';

// Browser: `npx playwright install chromium-headless-shell` (the revision this @playwright/test version pins).
export default defineConfig({
  testDir: './',
  timeout: 30_000,
  expect: {
    timeout: 5_000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  outputDir: '../../.data/test-results',
  use: {
    baseURL: 'http://127.0.0.1:5280',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
      },
    },
  ],
  webServer: {
    command: 'npx --workspace=@net-dojo/web vite preview --host 127.0.0.1 --port 5280 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:5280',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
