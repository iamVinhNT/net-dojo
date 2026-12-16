import { test, expect, type Page } from '@playwright/test';
import { WALK_VARIANTS, expectFocusVisible, seedTheme, walkFocus } from './helpers/focus-walk.js';

const TOKEN_A = 'a1'.repeat(32);
const TOKEN_B = 'b2'.repeat(32);

const sampleLabs = [
  {
    id: 'm2-ns-veth',
    title: 'Tạo namespace và veth',
    module: 2,
    kind: 'guided',
    level: 2,
    minutes: 20,
    order: 1,
    competencies: ['net.2.ns'],
    passed: false,
  },
];

function makeDetail(opts: {
  started: boolean;
  hintLevel: number;
  solutionShown: boolean;
  passed: boolean;
  lastResult?: Array<{ id: string; passed: boolean; weight: number; message: string; error?: boolean }>;
}) {
  return {
    id: 'm2-ns-veth',
    title: 'Tạo namespace và veth',
    module: 2,
    kind: 'guided',
    level: 2,
    minutes: 20,
    order: 1,
    competencies: ['net.2.ns'],
    passed: opts.passed,
    objectives: ['Tạo cặp veth nối hai namespace'],
    lesson: '## Thực hành\n\nDùng `ip link add` để nối `client` và `server`.',
    sysAdmin: true,
    nodes: ['client', 'server'],
    checks: [
      { id: 'c-link', description: 'Interface eth0 is up', weight: 1 },
      { id: 'c-ping', description: 'Client reaches server', weight: 1 },
    ],
    attempt: opts,
  };
}

function makeTopology(serverUp: boolean, readAt: string) {
  return {
    declared: {
      nodes: ['client', 'server'],
      links: [{ a: 'client:eth0', b: 'server:eth0' }],
      addresses: {
        'client:eth0': ['10.10.1.10/24'],
        'server:eth0': ['10.10.1.20/24'],
      },
      routes: {
        client: [{ to: 'default', via: '10.10.1.1', dev: 'eth0' }],
      },
    },
    live: [
      {
        node: 'client',
        interfaces: [{ name: 'eth0', up: true, addresses: ['10.10.1.10/24'] }],
        routes: [{ to: 'default', via: '10.10.1.1', dev: 'eth0' }],
      },
      {
        node: 'server',
        interfaces: [
          { name: 'eth0', up: serverUp, addresses: serverUp ? ['10.10.1.20/24'] : [] },
        ],
        routes: [],
      },
    ],
    readAt,
  };
}

async function setupLabMocks(page: Page) {
  let attempt = {
    started: false,
    hintLevel: 0,
    solutionShown: false,
    passed: false,
    lastResult: undefined as
      | Array<{ id: string; passed: boolean; weight: number; message: string; error?: boolean }>
      | undefined,
  };
  let checkCount = 0;
  let resetCalls = 0;
  let topoRefreshCount = 0;
  let sessionSeq = 0;
  const activeSockets: Array<{ close: (opts?: { code?: number; reason?: string }) => void }> = [];

  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/env', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sandbox: { state: attempt.started ? 'running' : 'absent', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: null },
        dind: { state: 'absent', imageTag: null, startedAt: null },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      }),
    })
  );
  await page.route('**/api/labs', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sampleLabs) })
  );
  await page.route('**/api/progress', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, labs: {} }) })
  );
  await page.route('**/api/labs/m2-ns-veth', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(makeDetail(attempt)) })
  );
  await page.route('**/api/labs/m2-ns-veth/start', (route) => {
    attempt = { ...attempt, started: true };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ attempt }) });
  });
  await page.route('**/api/labs/m2-ns-veth/check', (route) => {
    checkCount += 1;
    const passAll = checkCount >= 2;
    const checks = [
      { id: 'c-link', passed: true, weight: 1, message: 'OK' },
      {
        id: 'c-ping',
        passed: passAll,
        weight: 1,
        message: passAll ? 'OK' : 'Packet loss 100%',
      },
    ];
    attempt = { ...attempt, passed: passAll, lastResult: checks };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ allPassed: passAll, checks, attempt }),
    });
  });
  await page.route('**/api/labs/m2-ns-veth/hints/*', (route) => {
    const level = Number(route.request().url().split('/').pop());
    attempt = { ...attempt, hintLevel: level };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ level, hint: `Hint text for level ${level}`, attempt }),
    });
  });
  await page.route('**/api/labs/m2-ns-veth/solution', (route) => {
    attempt = { ...attempt, solutionShown: true };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ explanation: 'Run `ip link set eth0 up` on server.', attempt }),
    });
  });
  await page.route('**/api/labs/m2-ns-veth/reset', (route) => {
    resetCalls += 1;
    attempt = { ...attempt, started: true, lastResult: undefined };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ attempt }) });
  });
  await page.route('**/api/labs/m2-ns-veth/topology', (route) => {
    topoRefreshCount += 1;
    const serverUp = topoRefreshCount >= 2;
    const readAt = serverUp ? '2026-12-16T08:31:00.000Z' : '2026-12-16T08:30:00.000Z';
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(makeTopology(serverUp, readAt)),
    });
  });
  await page.route('**/api/terminal/sessions', async (route) => {
    if (route.request().method() === 'POST') {
      sessionSeq += 1;
      const body = route.request().postDataJSON() as { env: string; node: string };
      const id = String(sessionSeq).padStart(12, '0');
      const token = body.node === 'server' ? TOKEN_B : TOKEN_A;
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id,
          env: 'sandbox',
          node: body.node,
          token,
          createdAt: '2026-12-16T08:30:00.000Z',
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
  await page.route('**/api/terminal/sessions/*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  );
  await page.routeWebSocket(/\/api\/terminal\/sessions\/[0-9a-f]{12}\/ws/, (ws) => {
    activeSockets.push(ws);
    ws.onMessage(() => {
      ws.send('0node$ ');
    });
  });

  return {
    getResetCalls: () => resetCalls,
    closeAllWithReset: () => {
      for (const s of activeSockets) {
        s.close({ code: 1001, reason: 'sandbox reset' });
      }
    },
  };
}

test('Labs -> LabDetail flow: Start, Check, Hints 1..3, Solution, Reset, Terminal, Topology (A2)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');
  const mock = await setupLabMocks(page);

  await page.goto('/labs');
  await expect(page.getByTestId('lab-card-m2-ns-veth')).toBeVisible();
  await page.getByTestId('lab-card-m2-ns-veth').click();

  await expect(page).toHaveURL(/\/labs\/m2-ns-veth$/);
  await expect(page.getByTestId('lab-sysadmin-note')).toBeVisible();
  await expect(page.getByTestId('terminal-not-started')).toBeVisible();

  // Start lab
  await page.getByTestId('lab-start-button').click();
  await expect(page.getByTestId('node-terminal-panel')).toBeVisible();
  await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');

  // Switch node to server
  await page.getByTestId('terminal-node-server').click();
  await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');

  // Keyboard exit: Shift+Tab from xterm moves focus to Leave terminal button
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('terminal-leave-button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  // 1001 close shows reset banner + Reopen shell
  mock.closeAllWithReset();
  await expect(page.getByTestId('terminal-reset-banner')).toBeVisible();
  await page.getByTestId('terminal-reopen-button').click();
  await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');

  // Topology tab: down link dashed + word, missing address warning, Refresh updates state
  await page.getByTestId('tab-topology').click();
  await expect(page.getByTestId('topology-svg')).toBeVisible();
  await expect(page.getByTestId('topology-link-veth-0')).toHaveAttribute('data-down', 'true');
  await expect(page.getByTestId('topology-interfaces-table')).toContainText('expected 10.10.1.20/24, not set');

  await page.getByTestId('topology-refresh-button').click();
  await expect(page.getByTestId('topology-link-veth-0')).toHaveAttribute('data-down', 'false');

  // Check fail, then Check pass
  await page.getByTestId('lab-check-button').click();
  await expect(page.getByTestId('check-results-summary')).toHaveText('1 of 2 checks passed');
  await expect(page.getByTestId('check-result-c-ping')).toContainText('Packet loss 100%');

  await page.getByTestId('lab-check-button').click();
  await expect(page.getByTestId('check-results-summary')).toHaveText('2 of 2 checks passed');

  // Hints 1 -> 2 -> 3
  await page.getByTestId('lab-hint-button').click();
  await expect(page.getByTestId('lab-hint-1')).toContainText('Hint text for level 1');
  await page.getByTestId('lab-hint-button').click();
  await expect(page.getByTestId('lab-hint-2')).toContainText('Hint text for level 2');
  await page.getByTestId('lab-hint-button').click();
  await expect(page.getByTestId('lab-hint-3')).toContainText('Hint text for level 3');
  await expect(page.getByTestId('lab-hint-button')).toBeDisabled();

  // Solution confirm
  await page.getByTestId('lab-solution-button').click();
  await expect(page.getByTestId('lab-solution-dialog')).toBeVisible();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('lab-solution-section')).toContainText('ip link set eth0 up');

  // Reset confirm: Cancel does nothing, Confirm calls reset
  await page.getByTestId('lab-reset-button').click();
  const resetDialog = page.getByTestId('lab-reset-dialog');
  await expect(resetDialog).toContainText('net-dojo-sandbox');
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(resetDialog).toHaveCount(0);
  expect(mock.getResetCalls()).toBe(0);

  await page.getByTestId('lab-reset-button').click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(resetDialog).toHaveCount(0);
  expect(mock.getResetCalls()).toBe(1);
});

for (const v of WALK_VARIANTS) {
  test(`Labs and LabDetail focus walk and no horizontal scroll (${v.name}) (A3)`, async ({ page }) => {
    await page.setViewportSize({ width: v.width, height: v.height });
    await seedTheme(page, v.theme);
    await setupLabMocks(page);

    await page.goto('/labs');
    await expect(page.getByTestId('lab-card-m2-ns-veth')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
    expectFocusVisible(await walkFocus(page, { forcedColors: v.forcedColors, max: 80 }), 4);

    await page.goto('/labs/m2-ns-veth');
    await expect(page.getByTestId('lab-detail-page')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
    expectFocusVisible(await walkFocus(page, { forcedColors: v.forcedColors, max: 80 }), 5);
  });
}
