import { test, expect, type Page } from '@playwright/test';
import { WALK_VARIANTS, expectFocusVisible, seedTheme, walkFocus } from './helpers/focus-walk.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN_WS = 'c3'.repeat(32);

const KIND_NODES = [
  'net-dojo-k8s-control-plane',
  'net-dojo-k8s-worker',
  'net-dojo-k8s-worker2',
];

const samplePreflight = {
  ok: true,
  checks: [
    { code: 'DOCKER_UNAVAILABLE', ok: true, severity: 'error', message: 'Docker is running and you may use it.' },
    { code: 'CGROUP_V1', ok: true, severity: 'error', message: 'The host uses cgroup v2.' },
  ],
};

async function setupStageCEnvMocks(
  page: Page,
  options?: {
    dindState?: 'absent' | 'running' | 'error';
    k8sState?: 'absent' | 'running' | 'error';
    dindError?: string;
    k8sError?: string;
  }
) {
  let dindState = options?.dindState ?? 'running';
  let k8sState = options?.k8sState ?? 'absent';
  let deleteDindCalls = 0;
  let deleteK8sCalls = 0;

  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/preflight', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(samplePreflight) })
  );
  await page.route('**/api/exam/session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: null }) })
  );
  await page.route('**/api/env', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sandbox: { state: 'absent', imageTag: null, startedAt: null },
        dind:
          dindState === 'running'
            ? { state: 'running', imageTag: 'docker:29-dind', startedAt: '2026-12-17T08:00:00.000Z' }
            : dindState === 'error'
              ? {
                  state: 'error',
                  imageTag: 'docker:29-dind',
                  startedAt: null,
                  error: options?.dindError ?? 'Image preload failed: busybox',
                }
              : { state: 'absent', imageTag: null, startedAt: null },
        k8s:
          k8sState === 'running'
            ? { state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T08:05:00.000Z' }
            : k8sState === 'error'
              ? {
                  state: 'error',
                  imageTag: null,
                  startedAt: null,
                  jobId: JOB_ID,
                  error: options?.k8sError ?? 'kind create cluster failed',
                }
              : { state: 'absent', imageTag: null, startedAt: null },
      }),
    })
  );
  await page.route('**/api/env/k8s', (route) => {
    if (route.request().method() === 'POST') {
      k8sState = 'running';
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ jobId: JOB_ID }),
      });
    }
    if (route.request().method() === 'DELETE') {
      deleteK8sCalls += 1;
      k8sState = 'absent';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, env: 'k8s' }),
      });
    }
    return route.fallback();
  });
  await page.route('**/api/env/dind', (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    deleteDindCalls += 1;
    dindState = 'absent';
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, env: 'dind' }),
    });
  });
  await page.route(`**/api/jobs/${JOB_ID}/events*`, (route) => {
    const events = [
      { jobId: JOB_ID, seq: 0, kind: 'status', text: 'Creating kind network net-dojo-kind' },
      { jobId: JOB_ID, seq: 1, kind: 'line', text: 'Ensuring cluster "net-dojo-k8s" ...' },
      { jobId: JOB_ID, seq: 2, kind: 'line', text: 'Creating workstation net-dojo-workstation ...' },
      { jobId: JOB_ID, seq: 3, kind: 'done', text: 'Cluster ready' },
    ];
    const body = events.map((ev) => `data: ${JSON.stringify(ev)}\n\n`).join('');
    return route.fulfill({
      status: 200,
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      },
      body,
    });
  });

  return {
    getDeleteDindCalls: () => deleteDindCalls,
    getDeleteK8sCalls: () => deleteK8sCalls,
  };
}

test('Environment: Create cluster streams SSE progress/log, Delete dind and Delete cluster confirm exact resources (AC17)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');
  const api = await setupStageCEnvMocks(page, { dindState: 'running', k8sState: 'absent' });

  await page.goto('/environment');
  await expect(page.getByTestId('dind-status-badge')).toHaveText('Running');
  await expect(page.getByText('Kubernetes cluster not created')).toBeVisible();

  // Create cluster -> streams SSE progress and log lines
  await page.getByTestId('create-cluster-button').click();
  await expect(page.getByTestId('cluster-progress-panel')).toBeVisible();
  await expect(page.getByTestId('job-events-stream')).toHaveAttribute('aria-live', 'off');
  await expect(page.getByTestId('job-events-stream')).toContainText('Ensuring cluster "net-dojo-k8s"');
  await expect(page.getByTestId('job-events-stream')).toContainText('Creating workstation net-dojo-workstation');
  await expect(page.getByTestId('job-progress-heading')).toHaveText('Kubernetes cluster created');
  await expect(page.getByTestId('job-progress-heading')).not.toContainText(JOB_ID);
  await expect(page.getByTestId('job-success-banner')).toBeVisible();
  await expect(page.getByTestId('dismiss-progress-button')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);
  await expect(page.getByTestId('k8s-status-badge')).toHaveText('Running');

  // Delete dind asks confirmation and names container, network, volume
  await page.getByTestId('delete-dind-button').click();
  const dindDialog = page.getByTestId('delete-dind-dialog');
  await expect(dindDialog).toBeVisible();
  await expect(dindDialog).toContainText('net-dojo-dind');
  await expect(dindDialog).toContainText('net-dojo-dind-net');
  await expect(dindDialog).toContainText('net-dojo-dind-cache');
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(dindDialog).toHaveCount(0);
  expect(api.getDeleteDindCalls()).toBe(1);
  await expect(page.getByText('Docker-in-Docker not created')).toBeVisible();

  // Delete cluster asks confirmation and names cluster, container, network
  await page.getByTestId('delete-cluster-button').click();
  const k8sDialog = page.getByTestId('delete-cluster-dialog');
  await expect(k8sDialog).toBeVisible();
  await expect(k8sDialog).toContainText('net-dojo-k8s');
  await expect(k8sDialog).toContainText('net-dojo-workstation');
  await expect(k8sDialog).toContainText('net-dojo-kind');
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(k8sDialog).toHaveCount(0);
  expect(api.getDeleteK8sCalls()).toBe(1);
  await expect(page.getByText('Kubernetes cluster not created')).toBeVisible();
});

test('Environment: error states on dind and k8s explain what happened and what to do next (AC17)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');
  await setupStageCEnvMocks(page, {
    dindState: 'error',
    k8sState: 'error',
    dindError: 'Failed to preload alpine:3.20',
    k8sError: 'kind create cluster exited with code 1',
  });

  await page.goto('/environment');
  await expect(page.getByTestId('dind-status-badge')).toHaveText('Error');
  await expect(page.getByTestId('dind-error-banner')).toContainText('Failed to preload alpine:3.20');
  await expect(page.getByTestId('dind-error-banner')).toContainText('Check Docker and Environment checks');

  await expect(page.getByTestId('k8s-status-badge')).toHaveText('Error');
  await expect(page.getByTestId('k8s-error-banner')).toContainText('kind create cluster exited with code 1');
  await expect(page.getByTestId('k8s-error-banner')).toContainText('Check Docker and Environment checks');
});

for (const v of WALK_VARIANTS) {
  test(`Environment with 3 envs focus walk and no horizontal scroll (${v.name}) (AC17 a11y)`, async ({ page }) => {
    await page.setViewportSize({ width: v.width, height: v.height });
    await seedTheme(page, v.theme);
    await setupStageCEnvMocks(page, { dindState: 'running', k8sState: 'running' });

    await page.goto('/environment');
    await expect(page.getByTestId('dind-card')).toBeVisible();
    await expect(page.getByTestId('k8s-card')).toBeVisible();

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1);
    expect(await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(1);

    expectFocusVisible(await walkFocus(page, { forcedColors: v.forcedColors, max: 80 }), 5);
  });
}

test('Module 12 k8s lab: Start links to Environment when cluster absent, shows workstation + node views when running, Topology shows no-topology message (AC18)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');

  let k8sRunning = false;
  let labStarted = false;
  let requestedView = '';

  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/env', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sandbox: { state: 'absent', imageTag: null, startedAt: null },
        dind: { state: 'absent', imageTag: null, startedAt: null },
        k8s: k8sRunning
          ? { state: 'running', imageTag: 'kindest/node:v1.37.0', startedAt: '2026-12-17T08:05:00.000Z' }
          : { state: 'absent', imageTag: null, startedAt: null },
      }),
    })
  );
  await page.route('**/api/exam/session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: null }) })
  );
  await page.route('**/api/labs/m12-service-kube-proxy', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'm12-service-kube-proxy',
        title: 'Service và kube-proxy',
        module: 12,
        kind: 'guided',
        level: 3,
        minutes: 25,
        order: 2,
        env: 'k8s',
        competencies: ['net.12.service-kube-proxy'],
        passed: false,
        assisted: false,
        objectives: ['Quan sát rule nftables của kube-proxy trên node kind'],
        lesson: '## Thực hành\n\nKiểm tra Service từ `workstation` và xem rule trên node.',
        nodes: ['workstation'],
        checks: [{ id: 'c-svc', description: 'Service exists', weight: 1 }],
        attempt: {
          started: labStarted,
          hintLevel: 0,
          solutionShown: false,
          passed: false,
        },
      }),
    })
  );
  await page.route('**/api/labs/m12-service-kube-proxy/start', (route) => {
    labStarted = true;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        attempt: { started: true, hintLevel: 0, solutionShown: false, passed: false },
      }),
    });
  });
  await page.route('**/api/env/k8s/nodes', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ nodes: KIND_NODES }),
    })
  );
  await page.route('**/api/env/k8s/nodes/*/views/*', (route) => {
    const url = route.request().url();
    requestedView = url.split('/').pop() ?? '';
    const node = url.split('/nodes/')[1]?.split('/views/')[0] ?? '';
    const truncated = requestedView === 'conntrack';
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        node,
        view: requestedView,
        output: `table ip kube-proxy {\n  chain services { # ${node} ${requestedView}\n  }\n}`,
        truncated,
      }),
    });
  });
  await page.route('**/api/terminal/sessions', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '000000000012',
          env: 'k8s',
          node: 'workstation',
          token: TOKEN_WS,
          createdAt: '2026-12-17T08:10:00.000Z',
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
  await page.routeWebSocket(/\/api\/terminal\/sessions\/[0-9a-f]{12}\/ws/, (ws) => {
    ws.onMessage(() => {
      ws.send('workstation$ ');
    });
  });

  // 1. Cluster absent -> Start links to Environment page
  await page.goto('/labs/m12-service-kube-proxy');
  const envLink = page.getByTestId('lab-start-env-link');
  await expect(envLink).toBeVisible();
  await expect(envLink).toHaveAttribute('href', '/environment');

  // Topology tab is hidden for labs without network topology
  await expect(page.getByTestId('tab-topology')).toHaveCount(0);

  // 2. Cluster running -> Start lab -> confirm dialog -> workstation + kind node view entries appear
  k8sRunning = true;
  await page.reload();
  await page.getByTestId('lab-start-button').click();
  await expect(page.getByTestId('lab-start-dialog')).toContainText('Open terminal sessions close');
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('terminal-node-workstation')).toBeVisible();
  for (const node of KIND_NODES) {
    await expect(page.getByTestId(`terminal-node-view-${node}`)).toBeVisible();
  }

  // Click a kind node view entry -> fetches nft-ruleset and displays monospace output
  await page.getByTestId('terminal-node-view-net-dojo-k8s-worker').click();
  await expect(page.getByTestId('kind-node-view-panel')).toBeVisible();
  await expect(page.getByTestId('node-view-output')).toContainText('table ip kube-proxy');
  await expect(page.getByTestId('node-view-truncated')).toHaveCount(0);

  // Switch to conntrack view -> shows truncated banner
  await page.getByTestId('node-view-option-conntrack').click();
  await expect(page.getByTestId('node-view-output')).toContainText('net-dojo-k8s-worker conntrack');
  await expect(page.getByTestId('node-view-truncated')).toBeVisible();
});

test('Module 11 dind lab: shows dind terminal target and no-topology message (AC18)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTheme(page, 'light');

  let terminalEnv = '';

  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/env', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sandbox: { state: 'absent', imageTag: null, startedAt: null },
        dind: { state: 'running', imageTag: 'docker:29-dind', startedAt: '2026-12-17T08:00:00.000Z' },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      }),
    })
  );
  await page.route('**/api/exam/session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: null }) })
  );
  await page.route('**/api/labs/m11-docker-bridge-ports', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'm11-docker-bridge-ports',
        title: 'Docker bridge và publish port',
        module: 11,
        kind: 'guided',
        level: 3,
        minutes: 20,
        order: 1,
        env: 'dind',
        competencies: ['net.11.docker-bridge'],
        passed: false,
        assisted: false,
        objectives: ['Chạy container trong dind và kiểm tra port'],
        lesson: '## Thực hành\n\nChạy `docker ps` trong `dind`.',
        nodes: ['dind'],
        checks: [{ id: 'c-dind', description: 'Container running', weight: 1 }],
        attempt: {
          started: true,
          hintLevel: 0,
          solutionShown: false,
          passed: false,
        },
      }),
    })
  );
  await page.route('**/api/terminal/sessions', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { env: string; node: string };
      terminalEnv = body.env;
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '000000000011',
          env: body.env,
          node: body.node,
          token: TOKEN_WS,
          createdAt: '2026-12-17T08:10:00.000Z',
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
  await page.routeWebSocket(/\/api\/terminal\/sessions\/[0-9a-f]{12}\/ws/, (ws) => {
    ws.onMessage(() => {
      ws.send('dind# ');
    });
  });

  await page.goto('/labs/m11-docker-bridge-ports');
  await expect(page.getByTestId('terminal-node-dind')).toBeVisible();
  await expect.poll(() => terminalEnv).toBe('dind');

  await expect(page.getByTestId('tab-topology')).toHaveCount(0);
});

test('Environment: Retry error alert scrolls fully into viewport at 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await seedTheme(page, 'light');
  await setupStageCEnvMocks(page, {
    dindState: 'running',
    k8sState: 'error',
    k8sError: 'kind create cluster exited with code 1',
  });
  await page.route('**/api/env/k8s', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'DOCKER_UNAVAILABLE', message: 'Docker daemon unreachable' },
        }),
      });
    }
    return route.fallback();
  });

  await page.goto('/environment');
  await page.getByTestId('create-cluster-button').click();
  const alert = page.getByTestId('create-cluster-error');
  await expect(alert).toBeVisible();
  const retryBtn = alert.getByTestId('create-cluster-error-retry');
  await expect(retryBtn).toBeVisible();

  await expect
    .poll(async () => {
      const box = await alert.boundingBox();
      const btnBox = await retryBtn.boundingBox();
      if (!box || !btnBox) return false;
      const alertInView = box.y >= 0 && box.y + box.height <= 667 && box.x >= 0 && box.x + box.width <= 375;
      const btnInView = btnBox.y >= 0 && btnBox.y + btnBox.height <= 667 && btnBox.x >= 0 && btnBox.x + btnBox.width <= 375;
      return alertInView && btnInView;
    })
    .toBe(true);
});
