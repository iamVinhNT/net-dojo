import { test, expect, type Page } from '@playwright/test';
import { seedTheme } from './helpers/focus-walk.js';

const ENV_STATES = [
  {
    name: 'Running',
    reply: {
      status: 200,
      body: {
        sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: '2026-12-16T08:00:00.000Z' },
        dind: { state: 'absent', imageTag: null, startedAt: null },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      },
    },
  },
  {
    name: 'Not created',
    reply: {
      status: 200,
      body: {
        sandbox: { state: 'absent', imageTag: null, startedAt: null },
        dind: { state: 'absent', imageTag: null, startedAt: null },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      },
    },
  },
  {
    name: 'Failed',
    reply: {
      status: 500,
      body: { error: { code: 'INTERNAL_ERROR', message: 'boom' } },
    },
  },
];

async function mockApi(page: Page, envReply: { status: number; body: unknown }): Promise<void> {
  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/env', (route) =>
    route.fulfill({ status: envReply.status, contentType: 'application/json', body: JSON.stringify(envReply.body) })
  );
  await page.route('**/api/labs', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
  );
  await page.route('**/api/progress', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, labs: {} }) })
  );
  await page.route('**/api/preflight', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, checks: [] }) })
  );
}

async function overflowing(page: Page, container: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const box = document.querySelector<HTMLElement>(selector)!;
    const style = getComputedStyle(box);
    const rect = box.getBoundingClientRect();
    const left = rect.left + parseFloat(style.paddingLeft);
    const right = rect.right - parseFloat(style.paddingRight);
    return Array.from(box.querySelectorAll<HTMLElement>('a, button'))
      .filter((el) => el.getClientRects().length > 0)
      .flatMap((el) => {
        const r = el.getBoundingClientRect();
        const out = Math.max(left - r.left, r.right - right);
        return out > 0.5 ? [`${el.getAttribute('aria-label') ?? el.textContent?.trim()}: ${out.toFixed(1)}`] : [];
      });
  }, container);
}

for (const state of ENV_STATES) {
  test(`sidebar footer holds sandbox state, theme and collapse at 1280 px (${state.name})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedTheme(page, 'light');
    await mockApi(page, state.reply);
    await page.goto('/path');
    const sidebar = page.getByRole('complementary', { name: 'Sidebar navigation' });
    await expect(sidebar.getByRole('link', { name: `Sandbox · ${state.name}` })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('banner')).toHaveCount(0);
    expect(await overflowing(page, 'aside > div:last-child')).toEqual([]);
  });

  for (const width of [375, 320]) {
    test(`top bar and drawer hold controls at ${width} px (${state.name})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await seedTheme(page, 'light');
      await mockApi(page, state.reply);
      const envResponse = page.waitForResponse((res) => res.url().includes('/api/env'));
      await page.goto('/path');
      await envResponse;
      const bar = page.getByRole('banner');
      await expect(bar.getByRole('link', { name: `Sandbox · ${state.name}` })).toBeVisible({ timeout: 10_000 });
      expect(await overflowing(page, 'header')).toEqual([]);
      expect((await bar.getByText('Net Dojo').boundingBox())!.height).toBeLessThan(24);

      await bar.getByRole('button', { name: 'Toggle navigation menu' }).click();
      const drawer = page.getByRole('dialog', { name: 'Mobile Navigation' });
      await expect(drawer.getByRole('button', { name: 'Toggle theme' })).toBeVisible();
      expect(await overflowing(page, '[role="dialog"] > div:last-child')).toEqual([]);
    });
  }
}

test.describe('Shell layout metrics (A3)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`expanded/collapsed sidebar metrics at 1280 px (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await seedTheme(page, theme);
      await mockApi(page, ENV_STATES[0]!.reply);
      await page.goto('/path');

      const sidebar = page.getByRole('complementary', { name: 'Sidebar navigation' });
      await expect(sidebar).toBeVisible({ timeout: 10_000 });
      const expandedBox = (await sidebar.boundingBox())!;
      expect(Math.round(expandedBox.width)).toBe(224);

      const brandRow = sidebar.locator('[data-slot="sidebar-header"]');
      const brandBox = (await brandRow.boundingBox())!;
      expect(Math.round(brandBox.height)).toBe(56);

      await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click();
      await expect.poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0)).toBe(64);
      await expect(sidebar.getByRole('link', { name: 'Sandbox · Running' })).toBeVisible();
    });

    test(`top bar, mobile drawer Sheet (no blur, Escape focus return) at 375 px (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await seedTheme(page, theme);
      await mockApi(page, ENV_STATES[0]!.reply);
      await page.goto('/path');

      const bar = page.getByRole('banner');
      await expect(bar).toBeVisible({ timeout: 10_000 });
      expect(Math.round((await bar.boundingBox())!.height)).toBe(48);

      const menuBtn = bar.getByRole('button', { name: 'Toggle navigation menu' });
      await menuBtn.click();

      const drawer = page.getByRole('dialog', { name: 'Mobile Navigation' });
      await expect(drawer).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Close navigation menu' })).toBeFocused();
      const overlayBlur = await page
        .locator('[data-slot="sheet-overlay"]')
        .evaluate((el) => getComputedStyle(el).backdropFilter);
      expect(overlayBlur).toBe('none');

      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      await expect(menuBtn).toBeFocused();
    });
  }

  test('closes mobile drawer when viewport widens past 1024 px', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 800 });
    await seedTheme(page, 'light');
    await mockApi(page, ENV_STATES[0]!.reply);
    await page.goto('/path');

    const bar = page.getByRole('banner');
    await expect(bar).toBeVisible({ timeout: 10_000 });
    await bar.getByRole('button', { name: 'Toggle navigation menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Mobile Navigation' });
    await expect(drawer).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(drawer).toHaveCount(0);

    const sidebar = page.getByRole('complementary', { name: 'Sidebar navigation' });
    await sidebar.getByRole('link', { name: 'Environment' }).click({ timeout: 5_000 });
    await expect(page).toHaveURL(/\/environment$/);
  });
});
