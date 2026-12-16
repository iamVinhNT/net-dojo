import { test, expect, type Page } from '@playwright/test';
import { seedTheme } from './helpers/focus-walk.js';

const MOCKS = [
  {
    id: 'net-mock-1',
    title: 'NetOps Mock 1',
    minutes: 60,
    passPercent: 70,
    incidents: Array.from({ length: 8 }, (_, idx) => ({
      slot: idx + 1,
      lab: `i${idx + 1}-inc`,
      title: `Incident ${idx + 1} fault`,
      module: 3 + idx,
      weight: idx === 7 ? 16 : 12,
    })),
  },
];

function makeSession(opts?: {
  current?: string;
  remainingSeconds?: number;
  status?: 'active' | 'locked';
  reason?: 'submit' | 'time';
  checkedI2?: boolean;
}) {
  const status = opts?.status ?? 'active';
  const reason = opts?.reason ?? 'submit';
  const incidents = Array.from({ length: 8 }, (_, idx) => {
    const slot = idx + 1;
    const lab = `i${slot}-inc`;
    const checked = slot === 2 && opts?.checkedI2;
    return {
      slot,
      lab,
      title: `Incident ${slot} fault`,
      module: 3 + idx,
      weight: slot === 8 ? 16 : 12,
      objectives: [`Restore connectivity for incident ${slot}`],
      brief: `## Symptoms\n\nTraffic fails in incident ${slot}.`,
      nodes: [`i${slot}-client`, `i${slot}-server`],
      lastCheck: checked
        ? {
            at: '2026-12-16T10:05:00.000Z',
            checks: [{ id: 'c-reach', passed: true, weight: 1, message: 'OK' }],
          }
        : null,
    };
  });

  const result =
    status === 'locked'
      ? {
          mock: 'net-mock-1',
          reason,
          startedAt: '2026-12-16T10:00:00.000Z',
          finishedAt: '2026-12-16T10:15:00.000Z',
          score: 75,
          passPercent: 70,
          pass: true,
          incidents: incidents.map((inc, idx) => ({
            slot: inc.slot,
            lab: inc.lab,
            title: inc.title,
            module: inc.module,
            weight: inc.weight,
            score: idx < 6 ? 100 : 0,
            passed: idx < 6,
            checks: [
              {
                id: 'c-reach',
                passed: idx < 6,
                weight: 1,
                message: idx < 6 ? 'OK' : idx === 7 ? 'runner timeout' : 'Packet loss 100%',
                ...(idx === 7 ? { error: true } : {}),
              },
            ],
          })),
        }
      : null;

  return {
    id: 'exam-1',
    mock: 'net-mock-1',
    title: 'NetOps Mock 1',
    startedAt: '2026-12-16T10:00:00.000Z',
    deadlineAt: '2026-12-16T11:00:00.000Z',
    remainingSeconds: opts?.remainingSeconds ?? 2530,
    status,
    current: opts?.current ?? 'i1-inc',
    incidents,
    result,
  };
}

async function setupCommonRoutes(page: Page) {
  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/env', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: '2026-12-16T10:00:00.000Z' },
        dind: { state: 'absent', imageTag: null, startedAt: null },
        k8s: { state: 'absent', imageTag: null, startedAt: null },
      }),
    })
  );
  await page.route('**/api/preflight', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, checks: [] }) })
  );
  await page.route('**/api/progress', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, labs: {} }) })
  );
  await page.route('**/api/labs', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
  );
  await page.route('**/api/terminal/sessions', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
  );
}

test('exam flow: start, switch incident, check, reload mid-exam, submit, and view result', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedTheme(page, 'light');
  await setupCommonRoutes(page);

  let session: ReturnType<typeof makeSession> | null = null;
  const results: Array<NonNullable<ReturnType<typeof makeSession>['result']>> = [];

  await page.route('**/api/mocks', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCKS) })
  );
  await page.route('**/api/exam/session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ session, starting: null }),
    })
  );
  await page.route('**/api/exam/results', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ results }),
    })
  );
  await page.route('**/api/exam/start', (route) => {
    session = makeSession({ current: 'i1-inc', remainingSeconds: 2530 });
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ session, starting: null }),
    });
  });
  await page.route('**/api/exam/switch', (route) => {
    const body = route.request().postDataJSON() as { lab: string };
    session = makeSession({ current: body.lab, remainingSeconds: 2500 });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ session, starting: null }),
    });
  });
  await page.route('**/api/exam/check', (route) => {
    session = makeSession({ current: 'i2-inc', remainingSeconds: 2490, checkedI2: true });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        lab: 'i2-inc',
        checkedAt: '2026-12-16T10:05:00.000Z',
        checks: [{ id: 'c-reach', passed: true, weight: 1, message: 'OK' }],
      }),
    });
  });
  await page.route('**/api/exam/submit', (route) => {
    session = makeSession({ current: 'i2-inc', remainingSeconds: 2400, status: 'locked', reason: 'submit' });
    results.unshift(session.result!);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ session, starting: null }),
    });
  });

  await page.goto('/exam');
  await expect(page.getByTestId('mock-card-net-mock-1')).toBeVisible();
  await page.getByTestId('mock-start-net-mock-1').click();
  await expect(page.getByTestId('exam-start-dialog')).toBeVisible();
  await page.getByTestId('confirm-dialog-confirm').click();

  await expect(page.getByTestId('exam-runner')).toBeVisible();
  await expect(page.getByTestId('exam-countdown')).toContainText('42:10 left');
  await expect(page.getByTestId('sidebar-exam-timer')).toContainText('42:10');

  // Switch to incident 2
  await page.getByTestId('exam-incident-item-2').click();
  await expect(page.getByRole('heading', { name: 'Incident 2 fault' })).toBeVisible();

  // Check incident 2
  await page.getByTestId('exam-check-button').click();
  await expect(page.getByTestId('lab-check-results')).toContainText('1 of 1 checks passed');

  // Reload mid-exam preserves selected incident and remaining time
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Incident 2 fault' })).toBeVisible();
  await expect(page.getByTestId('exam-countdown')).toContainText('41:30 left');

  // Submit -> Result page
  await page.getByTestId('exam-submit-button').click();
  await expect(page.getByTestId('exam-submit-dialog')).toBeVisible();
  await page.getByTestId('submit-dialog-confirm').click();

  await expect(page).toHaveURL(/\/exam\/results\/1$/);
  await expect(page.getByTestId('result-score')).toHaveText('75%');
  await expect(page.getByTestId('result-verdict')).toContainText('Passed');
  await expect(page.getByTestId('result-reason')).toHaveText('Submitted');

  // Expand incident 8 to verify infra error is shown as could not run
  await page.getByTestId('result-incident-8').getByRole('button').click();
  await expect(page.getByTestId('result-incident-8')).toContainText('Could not run this check');
});

test('time up locks session and moves to result page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedTheme(page, 'dark');
  await setupCommonRoutes(page);

  const startedAt = Date.now();
  const lockedSession = makeSession({ remainingSeconds: 0, status: 'locked', reason: 'time' });
  await page.route('**/api/exam/session', (route) => {
    const currentSession =
      Date.now() - startedAt < 1_500 ? makeSession({ remainingSeconds: 1 }) : lockedSession;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ session: currentSession, starting: null }),
    });
  });
  await page.route('**/api/exam/results', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ results: [lockedSession.result!] }),
    })
  );

  await page.goto('/exam');
  await expect(page.getByTestId('exam-runner')).toBeVisible();
  await expect(page).toHaveURL(/\/exam\/results\/1$/, { timeout: 10_000 });
  await expect(page.getByTestId('result-reason')).toHaveText('Time ran out');
});

test('handles 503 EXAM_STATE_UNREADABLE, 409 EXAM_BUSY, and 409 EXAM_IN_PROGRESS on lab page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedTheme(page, 'light');
  await setupCommonRoutes(page);

  // 503 EXAM_STATE_UNREADABLE
  await page.route('**/api/exam/session', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'EXAM_STATE_UNREADABLE', message: 'corrupt json' } }),
    })
  );
  await page.goto('/exam');
  await expect(page.getByTestId('page-state-error')).toContainText('The exam session file could not be read.');

  // 409 EXAM_BUSY on Check
  const activeSession = makeSession({ remainingSeconds: 1200 });
  await page.route('**/api/exam/session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ session: activeSession, starting: null }),
    })
  );
  await page.route('**/api/exam/check', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'EXAM_BUSY', message: 'busy' } }),
    })
  );
  await page.goto('/exam');
  await page.getByTestId('exam-check-button').click();
  await expect(page.getByTestId('exam-busy-notice')).toContainText(
    'Another exam action is running, try again in a moment.'
  );

  // Lab page shows exam running banner and disables gated actions
  await page.route('**/api/labs/m1-ip', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'm1-ip',
        title: 'IP basics',
        module: 1,
        kind: 'guided',
        level: 1,
        minutes: 15,
        order: 1,
        competencies: ['net.1.ip'],
        passed: false,
        assisted: false,
        objectives: ['Configure IP'],
        lesson: 'Lesson',
        nodes: ['client'],
        checks: [{ id: 'c1', description: 'IP set', weight: 1 }],
        attempt: { started: true, hintLevel: 0, solutionShown: false, passed: false },
      }),
    })
  );
  await page.goto('/labs/m1-ip');
  await expect(page.getByTestId('lab-exam-running-banner')).toContainText('An exam is running.');
  await expect(page.getByTestId('lab-start-button')).toBeDisabled();
  await expect(page.getByTestId('lab-hint-button')).toBeDisabled();
  await expect(page.getByTestId('lab-solution-button')).toBeDisabled();
  await expect(page.getByTestId('lab-reset-button')).toBeDisabled();
});

for (const width of [1280, 375] as const) {
  test(`exam page is usable with no horizontal overflow at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedTheme(page, 'light');
    await setupCommonRoutes(page);

    const activeSession = makeSession({ remainingSeconds: 1800 });
    await page.route('**/api/exam/session', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ session: activeSession, starting: null }),
      })
    );

    await page.goto('/exam');
    await expect(page.getByTestId('exam-runner')).toBeVisible();

    if (width === 375) {
      await expect(page.getByTestId('exam-incident-select')).toBeVisible();
    } else {
      await expect(page.getByTestId('exam-incident-list')).toBeVisible();
    }

    const overflow = await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth > doc.clientWidth;
    });
    expect(overflow).toBe(false);
  });
}
