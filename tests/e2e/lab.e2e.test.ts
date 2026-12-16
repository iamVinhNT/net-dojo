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
    assisted: false,
  },
];

function makeDetail(
  opts: {
    started: boolean;
    hintLevel: number;
    solutionShown: boolean;
    passed: boolean;
    lastResult?: Array<{ id: string; passed: boolean; weight: number; message: string; error?: boolean }>;
  },
  durable: { passed: boolean; assisted: boolean },
  nodes: string[] = ['client', 'server']
) {
  return {
    id: 'm2-ns-veth',
    title: 'Tạo namespace và veth',
    module: 2,
    kind: 'guided',
    level: 2,
    minutes: 20,
    order: 1,
    competencies: ['net.2.ns'],
    passed: durable.passed,
    assisted: durable.assisted,
    objectives: ['Tạo cặp veth nối hai namespace'],
    lesson:
      '## Thực hành\n\nDùng `ip link add` để nối `client` và `server`.\n\n' +
      Array.from({ length: 20 }, (_, i) => `Step ${i + 1}: configure interface and verify route.`).join('\n\n'),
    sysAdmin: true,
    nodes,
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

async function setupLabMocks(
  page: Page,
  options?: { initialStarted?: boolean; nodes?: string[] }
) {
  const nodes = options?.nodes ?? ['client', 'server'];
  let attempt = {
    started: options?.initialStarted ?? false,
    hintLevel: 0,
    solutionShown: false,
    passed: false,
    lastResult: undefined as
      | Array<{ id: string; passed: boolean; weight: number; message: string; error?: boolean }>
      | undefined,
  };
  const durable = { passed: false, assisted: false };
  let checkCount = 0;
  let resetCalls = 0;
  let topoRefreshCount = 0;
  let sessionSeq = 0;
  const deletedSessionIds: string[] = [];
  const wsConnections: Array<{ url: string; firstFrame: unknown }> = [];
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
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(makeDetail(attempt, durable, nodes)) })
  );
  await page.route('**/api/labs/m2-ns-veth/start', (route) => {
    for (const s of activeSockets.splice(0)) {
      s.close({ code: 1001, reason: 'lab started' });
    }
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
    if (passAll && !durable.passed) {
      durable.passed = true;
      durable.assisted = attempt.hintLevel > 0 || attempt.solutionShown;
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ allPassed: passAll, checks, attempt, progressSaved: true }),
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
    // Close active WS with 1001 BEFORE responding (B1 repro)
    for (const s of activeSockets.splice(0)) {
      s.close({ code: 1001, reason: 'lab reset' });
    }
    attempt = { ...attempt, started: true, passed: false, lastResult: undefined };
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
  await page.route('**/api/terminal/sessions/*', (route) => {
    if (route.request().method() === 'DELETE') {
      deletedSessionIds.push(route.request().url().split('/').pop()!);
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  await page.routeWebSocket(/\/api\/terminal\/sessions\/[0-9a-f]{12}\/ws/, (ws) => {
    const record: { url: string; firstFrame: unknown } = { url: ws.url(), firstFrame: null };
    wsConnections.push(record);
    activeSockets.push(ws);
    ws.onMessage((msg) => {
      if (record.firstFrame === null && typeof msg === 'string') {
        try {
          record.firstFrame = JSON.parse(msg);
        } catch {
          record.firstFrame = msg;
        }
      }
      ws.send('0node$ ');
    });
  });

  return {
    getResetCalls: () => resetCalls,
    getDeletedSessionIds: () => deletedSessionIds,
    getWsConnections: () => wsConnections,
    closeAllWithReset: () => {
      for (const s of activeSockets.splice(0)) {
        s.close({ code: 1001, reason: 'sandbox reset' });
      }
    },
  };
}

test('Labs -> LabDetail flow: Start, Check, Hints 1..3, Solution, Reset reopens shell, Terminal, Topology (A2, B1, B6, B7, F5)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');
  const mock = await setupLabMocks(page);

  await page.goto('/labs');
  await expect(page.getByTestId('lab-card-m2-ns-veth')).toBeVisible();
  await page.getByTestId('lab-card-m2-ns-veth').click();

  await expect(page).toHaveURL(/\/labs\/m2-ns-veth$/);
  await expect(page.getByTestId('lab-sysadmin-note')).toBeVisible();
  await expect(page.getByTestId('terminal-not-started')).toBeVisible();

  // Start lab -> opens client session 000000000001 and sends first frame {columns, rows}
  await page.getByTestId('lab-start-button').click();
  await expect(page.getByTestId('node-terminal-panel')).toBeVisible();
  await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');
  await expect.poll(() => mock.getWsConnections()[0]?.firstFrame).toMatchObject({
    columns: expect.any(Number),
    rows: expect.any(Number),
  });
  expect(mock.getWsConnections()[0]?.url).toContain('/api/terminal/sessions/000000000001/ws');

  // Switch node to server: assert checked state & new WS session 000000000002
  const serverTab = page.getByTestId('terminal-node-server');
  await serverTab.click();
  await expect(serverTab).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');
  await expect.poll(() => mock.getWsConnections().length).toBe(2);
  expect(mock.getWsConnections()[1]?.url).toContain('/api/terminal/sessions/000000000002/ws');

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

  // Topology tab: down link dashed (stroke-dasharray) + visible "down", missing address warning, Refresh updates state
  await page.getByTestId('tab-topology').click();
  await expect(page.getByTestId('topology-svg')).toBeVisible();
  const vethGroup = page.getByTestId('topology-link-veth-0');
  await expect(vethGroup).toHaveAttribute('data-down', 'true');
  await expect(vethGroup.locator('line')).toHaveAttribute('stroke-dasharray', '6 4');
  await expect(vethGroup).toContainText('down');
  await expect(page.getByTestId('topology-interfaces-table')).toContainText('expected 10.10.1.20/24, not set');

  await page.getByTestId('topology-refresh-button').click();
  await expect(vethGroup).toHaveAttribute('data-down', 'false');

  // Check fail -> live status & results focused -> Check pass
  await page.getByTestId('lab-check-button').click();
  await expect(page.getByTestId('lab-check-live-status')).toHaveText('1 of 2 checks passed');
  await expect(page.getByTestId('check-results-summary')).toHaveText('1 of 2 checks passed');
  await expect(page.getByTestId('check-result-c-ping')).toContainText('Packet loss 100%');
  await expect(page.locator('#check-results-heading')).toBeFocused();

  await page.getByTestId('lab-check-button').click();
  await expect(page.getByTestId('lab-check-live-status')).toHaveText('All checks passed');
  await expect(page.getByTestId('lab-passed-badge')).toHaveText('Passed');

  // Hints 1 -> 2 -> 3 (button names NEXT hint)
  await expect(page.getByTestId('lab-hint-button')).toHaveText('Hint 1 of 3');
  await page.getByTestId('lab-hint-button').click();
  await expect(page.getByTestId('lab-hint-1')).toContainText('Hint text for level 1');
  await expect(page.getByTestId('lab-hint-button')).toHaveText('Hint 2 of 3');
  await page.getByTestId('lab-hint-button').click();
  await expect(page.getByTestId('lab-hint-2')).toContainText('Hint text for level 2');
  await expect(page.getByTestId('lab-hint-button')).toHaveText('Hint 3 of 3');
  await page.getByTestId('lab-hint-button').click();
  await expect(page.getByTestId('lab-hint-3')).toContainText('Hint text for level 3');
  await expect(page.getByTestId('lab-hint-button')).toBeDisabled();

  // Solution confirm
  await page.getByTestId('lab-solution-button').click();
  await expect(page.getByTestId('lab-solution-dialog')).toBeVisible();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('lab-solution-section')).toContainText('ip link set eth0 up');

  // Reset confirm: Cancel returns focus to Reset button and does nothing; Confirm closes WS with 1001 and terminal reopens!
  await page.getByTestId('lab-reset-button').click();
  const resetDialog = page.getByTestId('lab-reset-dialog');
  await expect(resetDialog).toContainText('net-dojo-sandbox');
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(resetDialog).toHaveCount(0);
  await expect(page.getByTestId('lab-reset-button')).toBeFocused();
  expect(mock.getResetCalls()).toBe(0);

  await page.getByTestId('lab-reset-button').click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(resetDialog).toHaveCount(0);
  expect(mock.getResetCalls()).toBe(1);
  // AC9: durable Passed badge survives Reset even when attempt.passed is cleared
  await expect(page.getByTestId('lab-passed-badge')).toHaveText('Passed');

  // B1: terminal must automatically reopen after Reset!
  await page.getByTestId('tab-terminal').click();
  await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');
});

test('5th node evicts oldest idle session via DELETE (F5)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');
  const mock = await setupLabMocks(page, { initialStarted: true, nodes: ['n1', 'n2', 'n3', 'n4', 'n5'] });

  await page.goto('/labs/m2-ns-veth');
  await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');

  for (const node of ['n2', 'n3', 'n4', 'n5']) {
    await page.getByTestId(`terminal-node-${node}`).click();
    await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');
  }

  await expect(page.getByTestId('terminal-evicted-notice')).toContainText('n1');
  expect(mock.getDeletedSessionIds()).toContain('000000000001');
});

for (const v of WALK_VARIANTS) {
  test(`Labs and started LabDetail (Terminal + Topology) focus walk and no horizontal scroll (${v.name}) (A3, F5)`, async ({ page }) => {
    await page.setViewportSize({ width: v.width, height: v.height });
    await seedTheme(page, v.theme);
    await setupLabMocks(page, { initialStarted: true });

    await page.goto('/labs');
    await expect(page.getByTestId('lab-card-m2-ns-veth')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
    expectFocusVisible(await walkFocus(page, { forcedColors: v.forcedColors, max: 80 }), 4);

    // Started lab page: Terminal tab
    await page.goto('/labs/m2-ns-veth');
    await expect(page.getByTestId('terminal-connection-badge')).toHaveText('Connected');
    if (v.width >= 1024) {
      // Review round 2 item 1: sticky toolbar stays pinned at top=0 when left column scrolls
      await page.getByTestId('lab-lesson-column').evaluate((el) => {
        el.scrollTop = 500;
      });
      const toolbarTop = await page.getByTestId('lab-toolbar-wrapper').evaluate((el) => el.getBoundingClientRect().top);
      expect(toolbarTop).toBeGreaterThanOrEqual(0);
      expect(toolbarTop).toBeLessThanOrEqual(24);
      await page.getByTestId('lab-lesson-column').evaluate((el) => {
        el.scrollTop = 0;
      });
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
    expectFocusVisible(await walkFocus(page, { forcedColors: v.forcedColors, max: 80 }), 6);

    // Started lab page: Topology tab
    await page.getByTestId('tab-topology').click();
    await expect(page.getByTestId('topology-svg')).toBeVisible();
    // Review round 2 item 2: topology wrapper must not shrink below SVG height at 375px
    const wrapperHeight = await page.getByTestId('topology-svg-wrapper').evaluate((el) => el.clientHeight);
    const svgBox = (await page.getByTestId('topology-svg').boundingBox())!;
    expect(wrapperHeight).toBeGreaterThanOrEqual(Math.floor(svgBox.height));
    expect(wrapperHeight).toBeGreaterThanOrEqual(140);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
  });
}
