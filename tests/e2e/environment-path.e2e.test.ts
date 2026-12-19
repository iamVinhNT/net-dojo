import { test, expect, type Page } from '@playwright/test';
import { WALK_VARIANTS, expectFocusVisible, seedTheme, walkFocus } from './helpers/focus-walk.js';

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

const samplePreflight = {
  ok: true,
  checks: [
    { code: 'DOCKER_UNAVAILABLE', ok: true, severity: 'error', message: 'Docker is running and you may use it.' },
    { code: 'CGROUP_V1', ok: true, severity: 'error', message: 'The host uses cgroup v2.' },
    { code: 'DISK_LOW', ok: true, severity: 'warning', message: '12.0 GB of disk is free. The whole course needs about 20.0 GB.' },
  ],
};

async function setupMockApi(page: Page, options?: { deleteBusyOnce?: boolean }) {
  let sandboxPresent = true;
  let deleteCalls = 0;
  let busyRemaining = options?.deleteBusyOnce ? 1 : 0;

  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/preflight', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(samplePreflight) })
  );
  await page.route('**/api/env', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sandbox: sandboxPresent
          ? { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: '2026-12-16T08:00:00.000Z' }
          : { state: 'absent', imageTag: null, startedAt: null },
        dind: { state: 'absent', imageTag: null, startedAt: null },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      }),
    })
  );
  await page.route('**/api/env/sandbox', (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    deleteCalls += 1;
    if (busyRemaining > 0) {
      busyRemaining -= 1;
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'LAB_BUSY', message: 'Lab operation in progress' } }),
      });
    }
    sandboxPresent = false;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, env: 'sandbox' }),
    });
  });
  await page.route('**/api/labs', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sampleLabs) })
  );
  await page.route('**/api/progress', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sampleProgress) })
  );

  return { getDeleteCalls: () => deleteCalls };
}

async function tabToElement(page: Page, locator: ReturnType<Page['locator']>, maxTabs = 20): Promise<void> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
  });
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate((el) => el === document.activeElement)) {
      return;
    }
  }
  throw new Error('Could not reach target element by Tab');
}

test('keyboard navigation from shell to Environment to Path and Delete sandbox flow (A2)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');
  const api = await setupMockApi(page, { deleteBusyOnce: true });

  await page.goto('/');
  await expect(page).toHaveURL(/\/path$/);
  await expect(page).toHaveTitle('Learning Path · Net Dojo');
  await expect(page.getByTestId('next-lab-card')).toContainText('Next lab: Chia subnet IPv4');
  await expect(page.getByTestId('path-module-0-count')).toHaveText('1 of 1 lab passed');
  await expect(page.getByTestId('path-module-1-count')).toHaveText('0 of 2 labs passed');
  await expect(page.getByTestId('path-module-2-count')).toHaveText('Labs coming in a later release');

  const sidebar = page.getByRole('complementary', { name: 'Sidebar navigation' });
  const envLink = sidebar.getByRole('link', { name: 'Environment' });
  await tabToElement(page, envLink);
  await expect(envLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/environment$/);
  await expect(page).toHaveTitle('Environment · Net Dojo');
  await expect(page.getByTestId('sandbox-card')).toBeVisible();

  // Escape closes dialog without calling DELETE
  await page.getByTestId('delete-sandbox-button').click();
  const dialog = page.getByTestId('delete-sandbox-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('net-dojo-sandbox');
  await expect(dialog).toContainText('net-dojo-net');
  await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('delete-sandbox-button')).toBeFocused();
  expect(api.getDeleteCalls()).toBe(0);

  // Confirm -> 409 LAB_BUSY shows inside dialog -> Confirm again deletes sandbox
  await page.getByTestId('delete-sandbox-button').click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('confirm-dialog-error')).toContainText(
    'A lab operation is currently running on the sandbox.'
  );
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Sandbox not created')).toBeVisible();

  // Return to Path via Tab + Enter (no .focus())
  const pathLink = sidebar.getByRole('link', { name: 'Path' });
  await tabToElement(page, pathLink);
  await expect(pathLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/path$/);
  await expect(page).toHaveTitle('Learning Path · Net Dojo');
});

test('clicking Cancel in Delete sandbox dialog makes no DELETE call', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');
  const api = await setupMockApi(page);

  await page.goto('/environment');
  await expect(page.getByTestId('sandbox-card')).toBeVisible();

  await page.getByTestId('delete-sandbox-button').click();
  const dialog = page.getByTestId('delete-sandbox-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('delete-sandbox-button')).toBeFocused();
  expect(api.getDeleteCalls()).toBe(0);
  await expect(page.getByTestId('sandbox-card')).toBeVisible();
});

test('Environment and Path show actionable page-level error states and recover on Retry (AC29)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');

  let failEnv = true;
  let failPath = true;

  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/preflight', (route) =>
    failEnv
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Preflight exploded' } }),
        })
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(samplePreflight) })
  );
  await page.route('**/api/env', (route) =>
    failEnv
      ? route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'DOCKER_UNAVAILABLE', message: 'Docker down' } }),
        })
      : route.fulfill({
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
    failPath
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'LAB_CATALOG_INVALID', message: 'Bad YAML' } }),
        })
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sampleLabs) })
  );
  await page.route('**/api/progress', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sampleProgress) })
  );

  // Environment error state + Retry recovery
  await page.goto('/environment');
  await expect(page.getByText('Could not run environment checks')).toBeVisible();
  await expect(page.getByText('Could not load sandbox status')).toBeVisible();
  await expect(page.getByText('Docker is not reachable or not running.')).toBeVisible();

  failEnv = false;
  await page.getByTestId('environment-checks-panel').getByRole('button', { name: 'Retry' }).click();
  await page.getByTestId('sandbox-section').getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('sandbox-card')).toBeVisible();

  // Path error state + Retry recovery
  await page.goto('/path');
  await expect(page.getByText('Could not load your learning path')).toBeVisible();
  await expect(page.getByText('One or more lab files failed validation when the API started.')).toBeVisible();

  failPath = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('next-lab-card')).toBeVisible();
});

for (const v of WALK_VARIANTS) {
  test(`Environment focus walk and no horizontal scroll (${v.name}) (A3, A4)`, async ({ page }) => {
    await page.setViewportSize({ width: v.width, height: v.height });
    await seedTheme(page, v.theme);
    await setupMockApi(page);

    await page.goto('/environment');
    await expect(page.getByTestId('sandbox-card')).toBeVisible();

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
    expect(await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(1);

    expectFocusVisible(await walkFocus(page, { forcedColors: v.forcedColors, max: 80 }), 4);
  });

  test(`Path focus walk and no horizontal scroll (${v.name}) (A3, A4)`, async ({ page }) => {
    await page.setViewportSize({ width: v.width, height: v.height });
    await seedTheme(page, v.theme);
    await setupMockApi(page);

    await page.goto('/path');
    await expect(page.getByTestId('next-lab-card')).toBeVisible();

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
    expect(await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(1);

    expectFocusVisible(await walkFocus(page, { forcedColors: v.forcedColors, max: 80 }), 6);
  });
}
