import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ERROR_CODES, EXAM_ERROR_CODES, type ExamResult } from '@net-dojo/shared';
import { ApiRequestError } from '../src/lib/api.js';
import { describeApiError } from '../src/lib/errors.js';
import { Countdown } from '../src/pages/Exam/Countdown.js';
import { ExamPage } from '../src/pages/Exam/ExamPage.js';
import {
  countdownAnnouncement,
  formatCountdown,
  formatDuration,
  formatScore,
  remainingSecondsAt,
  timerSeverity,
} from '../src/pages/Exam/format.js';
import { attemptNumber, incidentVerdict, resultByAttemptNumber, resultElapsedSeconds } from '../src/pages/Result/helpers.js';
import { EnvironmentPage } from '../src/pages/Environment/index.js';
import { LabDetailPage } from '../src/pages/LabDetail/index.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Exam timer helpers', () => {
  it('counts down from server remainingSeconds relative to fetchedAt', () => {
    const fetchedAt = 1_000_000;
    expect(remainingSecondsAt(600, fetchedAt, fetchedAt)).toBe(600);
    expect(remainingSecondsAt(600, fetchedAt, fetchedAt + 2_500)).toBe(598);
    expect(remainingSecondsAt(5, fetchedAt, fetchedAt + 10_000)).toBe(0);
  });

  it('formats MM:SS below one hour and H:MM:SS from one hour', () => {
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(125)).toBe('02:05');
    expect(formatCountdown(3599)).toBe('59:59');
    expect(formatCountdown(3600)).toBe('1:00:00');
  });

  it('steps severity at 10 minutes (600s) and 2 minutes (120s)', () => {
    expect(timerSeverity(601)).toBe('normal');
    expect(timerSeverity(600)).toBe('warning');
    expect(timerSeverity(121)).toBe('warning');
    expect(timerSeverity(120)).toBe('danger');
    expect(timerSeverity(0)).toBe('danger');
  });

  it('produces announcements only at 10-min, 2-min, and time-up marks', () => {
    expect(countdownAnnouncement(601)).toBe('');
    expect(countdownAnnouncement(600)).toBe('Less than 10 minutes remaining');
    expect(countdownAnnouncement(121)).toBe('Less than 10 minutes remaining');
    expect(countdownAnnouncement(120)).toBe('Less than 2 minutes remaining');
    expect(countdownAnnouncement(1)).toBe('Less than 2 minutes remaining');
    expect(countdownAnnouncement(0)).toBe('Time is up');
  });

  it('announces only when crossing 10-min and 2-min marks, not every second', () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    vi.setSystemTime(start);
    const onMark = vi.fn();
    const onZero = vi.fn();

    render(
      <Countdown
        remainingSeconds={602}
        fetchedAt={start}
        active={true}
        onZero={onZero}
        onMark={onMark}
      />
    );

    expect(screen.getByRole('timer')).toHaveTextContent('10:02 left');
    expect(onMark).not.toHaveBeenCalled();

    // Cross 600s mark
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('09:59 left');
    expect(onMark).toHaveBeenCalledTimes(1);
    expect(onMark).toHaveBeenLastCalledWith('Less than 10 minutes remaining');

    // Next second should NOT re-announce
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(onMark).toHaveBeenCalledTimes(1);

    // Advance past 120s mark (480s total from 602 -> 119s)
    act(() => {
      vi.advanceTimersByTime(479_000);
    });
    expect(onMark).toHaveBeenCalledTimes(2);
    expect(onMark).toHaveBeenLastCalledWith('Less than 2 minutes remaining');
  });
});

describe('Exam error mapping', () => {
  it('maps EXAM_BUSY, EXAM_IN_PROGRESS, and EXAM_STATE_UNREADABLE', () => {
    const busy = describeApiError(new ApiRequestError(EXAM_ERROR_CODES.EXAM_BUSY, 'busy', 409));
    expect(busy.cause).toBe('Another exam action is running, try again in a moment.');

    const inProg = describeApiError(new ApiRequestError(ERROR_CODES.EXAM_IN_PROGRESS, 'locked', 409));
    expect(inProg.cause).toBe('An exam is running.');

    const unreadable = describeApiError(new ApiRequestError(ERROR_CODES.EXAM_STATE_UNREADABLE, 'corrupt', 503));
    expect(unreadable.cause).toBe('The exam session file could not be read.');

    const active = describeApiError(new ApiRequestError(EXAM_ERROR_CODES.EXAM_ACTIVE, 'active', 409));
    expect(active.cause).toBe('An exam session is already active or starting.');
  });
});

describe('Result helpers', () => {
  const makeResult = (idx: number): ExamResult => ({
    mock: 'net-mock-1',
    reason: idx % 2 === 0 ? 'time' : 'submit',
    startedAt: '2026-12-16T10:00:00.000Z',
    finishedAt: `2026-12-16T10:${String(10 + idx).padStart(2, '0')}:00.000Z`,
    score: idx * 25,
    passPercent: 70,
    pass: idx * 25 >= 70,
    incidents: [],
  });

  it('maps 1-based attempt number from newest-first results array', () => {
    // results[0] is newest (attempt 3), results[2] is oldest (attempt 1)
    const results = [makeResult(3), makeResult(2), makeResult(1)];
    expect(attemptNumber(3, 0)).toBe(3);
    expect(attemptNumber(3, 2)).toBe(1);
    expect(resultByAttemptNumber(results, 1)?.score).toBe(25);
    expect(resultByAttemptNumber(results, 3)?.score).toBe(75);
    expect(resultByAttemptNumber(results, 0)).toBeUndefined();
    expect(resultByAttemptNumber(results, 4)).toBeUndefined();
  });

  it('labels incidents Passed, Partial, or Not fixed', () => {
    expect(incidentVerdict({ passed: true, score: 100 })).toBe('Passed');
    expect(incidentVerdict({ passed: false, score: 66.67 })).toBe('Partial');
    expect(incidentVerdict({ passed: false, score: 0 })).toBe('Not fixed');
    // AC8: a broken guard check has its own label; results graded before the field existed still read.
    expect(incidentVerdict({ passed: false, score: 0, guardBroken: true })).toBe('Broke a working part');
    expect(incidentVerdict({ passed: false, score: 0, guardBroken: false })).toBe('Not fixed');
  });

  it('formats duration and score', () => {
    expect(resultElapsedSeconds({ startedAt: '2026-12-16T10:00:00.000Z', finishedAt: '2026-12-16T10:05:30.000Z' })).toBe(
      330
    );
    expect(formatDuration(330)).toBe('5 min 30 s');
    expect(formatScore(75.5)).toBe('75.5%');
    expect(formatScore(100)).toBe('100%');
  });
});

describe('LabDetailPage during active exam', () => {
  it('shows exam running banner and disables Start, Hint, Solution, and Reset', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/labs/m1-ip')) {
          return new Response(
            JSON.stringify({
              id: 'm1-ip',
              title: 'IP basics',
              module: 1,
              kind: 'guided',
              level: 1,
              minutes: 15,
              order: 1,
              env: 'sandbox',
              competencies: ['net.1.ip'],
              passed: false,
              assisted: false,
              objectives: ['Configure IP'],
              lesson: 'Lesson',
              nodes: ['client'],
              checks: [{ id: 'c1', description: 'IP set', weight: 1 }],
              attempt: { started: true, hintLevel: 0, solutionShown: false, passed: false },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.endsWith('/api/env')) {
          return new Response(
            JSON.stringify({
              sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: null },
              dind: { state: 'absent', imageTag: null, startedAt: null },
              k8s: { state: 'absent', imageTag: null, startedAt: null },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.endsWith('/api/exam/session')) {
          return new Response(
            JSON.stringify({
              starting: null,
              session: {
                id: 'ex-1',
                mock: 'net-mock-1',
                title: 'Mock Exam 1',
                startedAt: '2026-12-16T10:00:00.000Z',
                deadlineAt: '2026-12-16T11:00:00.000Z',
                remainingSeconds: 1800,
                status: 'active',
                current: 'i1-arp',
                incidents: [
                  {
                    slot: 1,
                    lab: 'i1-arp',
                    title: 'Incident 1',
                    module: 3,
                    weight: 10,
                    objectives: ['Fix'],
                    brief: 'Symptoms',
                    nodes: ['i1-client'],
                    lastCheck: null,
                  },
                ],
                result: null,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/labs/m1-ip']}>
          <Routes>
            <Route path="/labs/:id" element={<LabDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const banner = await screen.findByTestId('lab-exam-running-banner');
    expect(banner).toHaveTextContent('An exam is running.');
    expect(screen.getByTestId('lab-start-button')).toBeDisabled();
    expect(screen.getByTestId('lab-hint-button')).toBeDisabled();
    expect(screen.getByTestId('lab-solution-button')).toBeDisabled();
    expect(screen.getByTestId('lab-reset-button')).toBeDisabled();
    // AC10 of docs/specs/2026-12-17-stage-b-hardening.md: panels say why there is no shell, not "Start the lab first".
    expect(screen.queryByText(/Start the lab first/)).toBeNull();
    const terminal = screen.getByTestId('terminal-exam-running');
    expect(terminal).toHaveTextContent('An exam is running');
    expect(within(terminal).getByRole('link', { name: /exam/i })).toHaveAttribute('href', '/exam');
  });
});

describe('ExamRunner timer stability on Check (B1)', () => {
  it('does not jump the countdown back when Check updates cached session', async () => {
    vi.useFakeTimers();
    const startMs = 1_000_000;
    vi.setSystemTime(startMs);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/exam/session')) {
          return new Response(
            JSON.stringify({
              starting: null,
              session: {
                id: 'ex-1',
                mock: 'net-mock-1',
                title: 'Mock Exam 1',
                startedAt: '2026-12-16T10:00:00.000Z',
                deadlineAt: '2026-12-16T11:00:00.000Z',
                remainingSeconds: 3000,
                status: 'active',
                current: 'i1-arp',
                incidents: [
                  {
                    slot: 1,
                    lab: 'i1-arp',
                    title: 'Incident 1',
                    module: 3,
                    weight: 10,
                    objectives: ['Fix'],
                    brief: 'Symptoms',
                    nodes: ['i1-client'],
                    lastCheck: null,
                  },
                ],
                result: null,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.endsWith('/api/exam/check')) {
          return new Response(
            JSON.stringify({
              lab: 'i1-arp',
              checkedAt: '2026-12-16T10:00:08.000Z',
              checks: [{ id: 'c1', description: 'Reachable', passed: true, weight: 1, message: 'OK' }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.endsWith('/api/terminal/sessions')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'not found' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      })
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/exam']}>
          <Routes>
            <Route path="/exam" element={<ExamPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByTestId('exam-countdown')).toHaveTextContent('50:00 left');

    // Advance 8 seconds before Check
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByTestId('exam-countdown')).toHaveTextContent('49:52 left');

    fireEvent.click(screen.getByTestId('exam-check-button'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByTestId('lab-check-results')).toHaveTextContent('Reachable');
    expect(screen.getByTestId('exam-countdown')).toHaveTextContent('49:52 left');
  });
});

describe('EnvironmentPage during active exam (F6)', () => {
  it('disables Delete sandbox while an exam is running', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/preflight')) {
          return new Response(JSON.stringify({ ok: true, checks: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.endsWith('/api/env')) {
          return new Response(
            JSON.stringify({
              sandbox: { state: 'running', imageTag: 'net-dojo-sandbox:0.1.0', startedAt: null },
              dind: { state: 'absent', imageTag: null, startedAt: null },
              k8s: { state: 'absent', imageTag: null, startedAt: null },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url.endsWith('/api/exam/session')) {
          return new Response(
            JSON.stringify({
              starting: { mock: 'net-mock-1', state: 'running', done: 2, total: 8 },
              session: null,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected URL ${url}`);
      })
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/environment']}>
          <Routes>
            <Route path="/environment" element={<EnvironmentPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const deleteBtn = await screen.findByTestId('delete-sandbox-button');
    expect(deleteBtn).toBeDisabled();
  });
});

describe('ExamRunner incident title (AC9)', () => {
  it('clamps the list title with a full-title tooltip and shows the title once in the content', async () => {
    const title = 'Sự cố máy chủ ở subnet private không truy cập được Internet';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        if (url.endsWith('/api/exam/session')) {
          return json({
            starting: null,
            session: {
              id: 'ex-1',
              mock: 'net-mock-1',
              title: 'Mock Exam 1',
              startedAt: '2026-12-16T10:00:00.000Z',
              deadlineAt: '2026-12-16T11:00:00.000Z',
              remainingSeconds: 3000,
              status: 'active',
              current: 'i8-case',
              incidents: [
                {
                  slot: 1,
                  lab: 'i8-case',
                  title,
                  module: 10,
                  weight: 1,
                  objectives: ['Fix'],
                  brief: `# ${title}\n\nSymptoms here.`,
                  nodes: ['i8-a'],
                  lastCheck: null,
                },
              ],
              result: null,
            },
          });
        }
        if (url.endsWith('/api/terminal/sessions')) return json([]);
        return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
      })
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/exam']}>
          <Routes>
            <Route path="/exam" element={<ExamPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    const item = await screen.findByTestId('exam-incident-item-1');
    const listTitle = within(item).getByText(title);
    expect(listTitle).toHaveClass('line-clamp-2');
    expect(listTitle).toHaveAttribute('title', title);
    // List entry and the h1 only: the brief's own leading "# title" is not rendered again.
    expect(screen.getAllByText(title)).toHaveLength(2);
    expect(screen.getByText('Symptoms here.')).toBeInTheDocument();
  });
});
