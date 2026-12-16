import { test, expect, type Page } from '@playwright/test';
import { seedTheme } from './helpers/focus-walk.js';

async function mockApi(page: Page): Promise<void> {
  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/env', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: '2026-12-16T08:00:00.000Z' },
        dind: { state: 'absent', imageTag: null, startedAt: null },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      }),
    })
  );
  await page.route('**/api/labs', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
  );
  await page.route('**/api/progress', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, labs: {} }) })
  );
}

test.describe('Route error boundary', () => {
  test('isolates chunk failure to its route and allows navigating to other routes', async ({ page }) => {
    await seedTheme(page, 'light');
    await mockApi(page);

    // Abort the lazy EnvironmentPage chunk so dynamic import rejects
    await page.route(
      (url) => /Environment/i.test(url.pathname) && url.pathname.endsWith('.js'),
      (route) => route.abort()
    );

    await page.goto('/environment');
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('This page could not load.');
    await expect(alert).toContainText('Reload the page to try again.');
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();

    await page.getByRole('link', { name: 'Path', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Learning Path' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
