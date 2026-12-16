import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, defineConfig, devices } from '@playwright/test';

function resolveCachedChromium(): string | undefined {
  if (fs.existsSync(chromium.executablePath())) return undefined;
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  const candidate = path.join(cacheDir, 'chromium_headless_shell-1255', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
  return fs.existsSync(candidate) ? candidate : undefined;
}

const cachedExecutable = resolveCachedChromium();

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
        ...(cachedExecutable ? { launchOptions: { executablePath: cachedExecutable } } : {}),
      },
    },
  ],
  webServer: {
    command: 'npx --workspace=@net-dojo/web vite preview --host 127.0.0.1 --port 5280 --strictPort',
    url: 'http://127.0.0.1:5280',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
