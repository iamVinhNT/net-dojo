import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import {
  CheckResult,
  EXAM_ERROR_CODES,
  ExamResult,
  LabId,
  MockId,
  type ExamCheckResponse,
  type ExamIncidentResult,
  type ExamResultsResponse,
  type ExamSessionResponse,
  type ExamSessionView,
  type ExamStarting,
  type Lab,
} from '@net-dojo/shared';
import { examSessionFile } from '../config/paths.js';
import { SANDBOX_CONTAINER, deleteSandbox, startSandbox } from '../env/sandbox.js';
import { createDockerNodeRunner, evaluateChecks } from '../labs/evaluator/index.js';
import { getLoadedMocks, type LoadedLab, type LoadedMock } from '../labs/loader/index.js';
import { LabBusyError } from '../labs/runtime/errors.js';
import { acquireSandboxLock } from '../labs/runtime/lock.js';
import { getLabRuntime, runDefaultOnBeforeSandboxRecreate, type CreateRunnerFn, type EvaluateChecksFn } from '../labs/runtime/service.js';
import { writeJsonFileAtomic } from '../progress/file.js';
import { ExamError, examActive, examBusy, examIncidentNotFound, examMockNotFound, examNotActive, examStateUnreadable } from './errors.js';

// Mock incident exam (PRD AC20-AC23, docs/ARCHITECTURE.md "Thi thử"). One session at a time; the server
// owns the clock. The session is written only once the sandbox is built.

const EXAM_FILE_VERSION = 1;
const MAX_EXAM_FILE_BYTES = 5 * 1024 * 1024;
const BUSY_RETRY_MS = 2_000;

const IsoTime = z.iso.datetime();
const StoredSession = z.strictObject({
  id: z.string(),
  mock: MockId,
  startedAt: IsoTime,
  deadlineAt: IsoTime,
  status: z.enum(['active', 'locked']),
  current: LabId,
  lastChecks: z.record(LabId, z.strictObject({ at: IsoTime, checks: z.array(CheckResult) })),
  result: ExamResult.nullable(),
});
type StoredSession = z.infer<typeof StoredSession>;

const ExamFile = z.strictObject({
  version: z.literal(EXAM_FILE_VERSION),
  session: StoredSession.nullable(),
  results: z.array(ExamResult),
});
type ExamFile = z.infer<typeof ExamFile>;

export interface ExamEngineOptions {
  getMocks?: () => readonly LoadedMock[];
  file?: string;
  now?: () => Date;
  containerName?: string;
  /** Builds a fresh sandbox with the topology and setup of each lab in turn. */
  startSandbox?: (labs: readonly Lab[], onLabReady: (done: number) => void) => Promise<void>;
  /** Removes the sandbox after a failed Start, so no half-built sandbox is left without an owner. */
  deleteSandbox?: () => Promise<void>;
  evaluateChecks?: EvaluateChecksFn;
  createNodeRunner?: CreateRunnerFn;
  /** Closes terminal sessions: before the sandbox changes owner and before the final grading. */
  closeTerminals?: () => Promise<void> | void;
  /** Tells the lab runtime its lab no longer owns the sandbox. */
  onSandboxTaken?: () => void;
  logger?: { error(obj: unknown, msg: string): void };
}

/** Nodes the running exam owns, and the incident Terminal and Topology serve. */
export interface ExamOwner {
  nodes: ReadonlySet<string>;
  /** Ids of the exam's incidents (not in the lab catalog). */
  incidents: ReadonlySet<string>;
  current: LoadedLab;
}

export class ExamEngine {
  private readonly getMocks: () => readonly LoadedMock[];
  private readonly file: string;
  private readonly now: () => Date;
  private readonly containerName: string;
  private readonly buildSandbox: NonNullable<ExamEngineOptions['startSandbox']>;
  private readonly removeSandbox: () => Promise<void>;
  private readonly evaluate: EvaluateChecksFn;
  private readonly createRunner: CreateRunnerFn;
  private readonly closeTerminals: () => Promise<void> | void;
  private readonly onSandboxTaken: () => void;
  private readonly logger: NonNullable<ExamEngineOptions['logger']>;
  private starting: ExamStarting | null = null;
  private startTask: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  /** True while the final grading runs: the exam no longer owns the sandbox for new shells. */
  private grading = false;
  /** Cleanup of a session dropped because its mock left labs/mock/ (closing terminals, removing the sandbox). */
  private orphanCleanup: Promise<void> = Promise.resolve();

  constructor(options: ExamEngineOptions = {}) {
    this.getMocks = options.getMocks ?? (() => getLoadedMocks());
    this.file = options.file ?? examSessionFile();
    this.now = options.now ?? (() => new Date());
    this.containerName = options.containerName ?? SANDBOX_CONTAINER;
    this.buildSandbox = options.startSandbox ?? ((labs, onLabReady) => startSandbox(labs, {}, onLabReady));
    this.removeSandbox = options.deleteSandbox ?? (() => deleteSandbox());
    this.evaluate = options.evaluateChecks ?? evaluateChecks;
    this.createRunner = options.createNodeRunner ?? createDockerNodeRunner;
    this.closeTerminals = options.closeTerminals ?? runDefaultOnBeforeSandboxRecreate;
    this.onSandboxTaken = options.onSandboxTaken ?? (() => getLabRuntime().onSandboxDeleted());
    this.logger = options.logger ?? { error: (obj, msg) => console.error(msg, obj) };
  }

  /** Re-arms the deadline timer of a session that was active when the API stopped. */
  resume(): void {
    try {
      const session = this.read().session;
      if (session?.status === 'active') this.scheduleExpiry(session);
    } catch (err) {
      this.logger.error({ err }, 'Exam file unreadable at startup');
    }
  }

  /** Resolves when the background Start (if any) has finished. For tests and shutdown. */
  whenStarted(): Promise<void> {
    return this.startTask;
  }

  /** AC22: hints, solutions, lab Start/Reset and sandbox Delete are refused while this is true. Throws when the file is unreadable. */
  gateClosed(): boolean {
    return this.starting?.state === 'running' || this.read().session?.status === 'active';
  }

  /** The running exam's nodes and current incident, or null when no session is active. */
  owner(): ExamOwner | null {
    const session = this.read().session;
    // Past the deadline or once grading starts no new shell opens, even before the (possibly delayed) final grading.
    if (this.grading || session?.status !== 'active' || this.now().getTime() >= Date.parse(session.deadlineAt)) return null;
    const mock = this.mockOf(session.mock);
    return {
      nodes: new Set(mock.labs.flatMap((l) => l.topology?.nodes ?? [])),
      incidents: new Set(mock.labs.map((l) => l.id)),
      current: this.incidentOf(mock, session.current),
    };
  }

  async session(): Promise<ExamSessionResponse> {
    await this.expireIfDue();
    await this.orphanCleanup;
    return this.response();
  }

  async results(): Promise<ExamResultsResponse> {
    await this.expireIfDue();
    await this.orphanCleanup;
    return { results: this.read().results };
  }

  start(mockId: string): ExamSessionResponse {
    const file = this.read();
    if (this.starting?.state === 'running' || file.session?.status === 'active') throw examActive();
    const mock = this.getMocks().find((m) => m.id === mockId);
    if (!mock) throw examMockNotFound(mockId);
    const release = this.lockOrBusy();

    const starting: ExamStarting = { mock: mock.id, state: 'running', done: 0, total: mock.labs.length };
    this.starting = starting;
    this.startTask = (async () => {
      try {
        // Lab runtime first: if closing terminals fails, the old lab must not look as if it still ran.
        this.onSandboxTaken();
        await this.closeTerminals();
        await this.buildSandbox(mock.labs, (done) => {
          starting.done = done;
        });
        const now = this.now();
        const session: StoredSession = {
          id: randomUUID(),
          mock: mock.id,
          startedAt: now.toISOString(),
          deadlineAt: new Date(now.getTime() + mock.minutes * 60_000).toISOString(),
          status: 'active',
          current: mock.labs[0]!.id,
          lastChecks: {},
          result: null,
        };
        const latest = this.read();
        this.write({ ...latest, session });
        this.starting = null;
        this.scheduleExpiry(session);
      } catch (err) {
        this.logger.error({ err, mock: mock.id }, 'Exam start failed');
        await this.removeSandbox().catch((e: unknown) => this.logger.error({ err: e }, 'Removing the half-built exam sandbox failed'));
        this.starting = { ...starting, state: 'failed', error: 'Building the exam sandbox failed. See the API log, then start again.' };
      } finally {
        release();
      }
    })();
    return this.response();
  }

  async switch(labId: string): Promise<ExamSessionResponse> {
    if (await this.expireIfDue()) throw examNotActive();
    const file = this.read();
    const session = this.activeSession(file);
    this.incidentOf(this.mockOf(session.mock), labId);
    this.write({ ...file, session: { ...session, current: labId } });
    return this.response();
  }

  /** Checks the current incident: per-check results, nothing saved to progress (user choice 2026-12-16). */
  async check(): Promise<ExamCheckResponse> {
    if (await this.expireIfDue()) throw examNotActive();
    const release = this.lockOrBusy();
    try {
      const session = this.activeSession(this.read());
      const lab = this.incidentOf(this.mockOf(session.mock), session.current);
      const { checks } = await this.evaluate(lab.checks, this.createRunner(this.containerName));
      const at = this.now().toISOString();
      const latest = this.read();
      const fresh = this.activeSession(latest);
      this.write({ ...latest, session: { ...fresh, lastChecks: { ...fresh.lastChecks, [lab.id]: { at, checks } } } });
      return { lab: lab.id, checkedAt: at, checks };
    } finally {
      release();
    }
  }

  async submit(): Promise<ExamSessionResponse> {
    this.activeSession(this.read());
    // Past the deadline the session ends as 'time', whoever asks first.
    if (!(await this.expireIfDue())) await this.lockAndGrade('submit');
    // Past the deadline with the lock held (a Check runs): the timer grades it later; say so instead of 200 'active'.
    else if (this.read().session?.status === 'active') throw examBusy();
    return this.response();
  }

  async abandon(): Promise<ExamSessionResponse> {
    // Under the lock: an abandon during the final grading would otherwise be undone by its write.
    const release = this.lockOrBusy();
    try {
      const file = this.read();
      this.activeSession(file);
      this.clearTimer();
      this.write({ ...file, session: null });
      await Promise.resolve(this.closeTerminals()).catch((err: unknown) => this.logger.error({ err }, 'Closing terminals failed'));
      await this.removeExamSandbox();
    } finally {
      release();
    }
    return this.response();
  }

  /** Locks and grades an active session past its deadline. True when the session is (now) over. */
  private async expireIfDue(): Promise<boolean> {
    const session = this.read().session;
    if (session?.status !== 'active') return false;
    if (this.now().getTime() < Date.parse(session.deadlineAt)) return false;
    try {
      await this.lockAndGrade('time');
    } catch (err) {
      if (!(err instanceof ExamError && err.code === EXAM_ERROR_CODES.EXAM_BUSY)) throw err;
      // Time is up: shells close now, not when the running Check releases the lock.
      await Promise.resolve(this.closeTerminals()).catch((e: unknown) => this.logger.error({ err: e }, 'Closing terminals failed'));
      this.retryExpiry();
    }
    return true;
  }

  private async lockAndGrade(reason: 'submit' | 'time'): Promise<void> {
    const release = this.lockOrBusy();
    try {
      const session = this.read().session;
      if (session?.status !== 'active') return;
      // No more edits once time is up or the learner submitted.
      this.grading = true;
      await Promise.resolve(this.closeTerminals()).catch((err: unknown) => this.logger.error({ err }, 'Closing terminals failed'));
      const mock = this.mockOf(session.mock);
      const runner = this.createRunner(this.containerName);
      // In parallel: a failing check retries up to its retryMs, so 8 incidents in a row could take minutes.
      const graded = await Promise.all(
        mock.labs.map(async (lab, i): Promise<{ incident: ExamIncidentResult; raw: number }> => {
          let checks: CheckResult[];
          try {
            checks = (await this.evaluate(lab.checks, runner)).checks;
          } catch (err) {
            this.logger.error({ err, lab: lab.id }, 'Final exam check failed to run');
            checks = lab.checks.map((c) => ({ id: c.id, passed: false, weight: c.weight, description: c.description, message: 'Could not run this check', error: true }));
          }
          // Guard checks (atStart: pass) hold at start, so they earn nothing; breaking one zeroes the incident.
          const guards = new Set(lab.checks.filter((c) => c.atStart === 'pass').map((c) => c.id));
          const ok = (c: CheckResult) => c.passed && !c.error;
          const guardBroken = checks.some((c) => guards.has(c.id) && !ok(c));
          const scored = checks.filter((c) => !guards.has(c.id));
          const total = scored.reduce((n, c) => n + c.weight, 0);
          const earned = scored.reduce((n, c) => n + (ok(c) ? c.weight : 0), 0);
          const raw = guardBroken || total === 0 ? 0 : (earned / total) * 100;
          return {
            raw,
            incident: {
              slot: i + 1,
              lab: lab.id,
              title: lab.title,
              module: lab.module,
              weight: mock.incidents[i]!.weight,
              score: floorScore(raw),
              passed: !guardBroken && total > 0 && earned === total,
              guardBroken,
              checks,
            },
          };
        }),
      );
      const incidents = graded.map((g) => g.incident);
      const weights = incidents.reduce((n, inc) => n + inc.weight, 0);
      // Compare the unrounded score: 69.996 must not pass a 70% threshold.
      const rawScore = graded.reduce((n, g) => n + g.incident.weight * g.raw, 0) / weights;
      const score = floorScore(rawScore);
      const result: ExamResult = {
        mock: mock.id,
        reason,
        startedAt: session.startedAt,
        finishedAt: reason === 'time' ? session.deadlineAt : this.now().toISOString(),
        score,
        passPercent: mock.passPercent,
        pass: reachesThreshold(rawScore, mock.passPercent),
        incidents,
      };
      const latest = this.read();
      const fresh = latest.session;
      if (fresh?.id !== session.id || fresh.status !== 'active') return;
      this.write({ ...latest, session: { ...fresh, status: 'locked', result }, results: [result, ...latest.results].slice(0, MAX_RESULTS) });
      this.clearTimer();
      await this.removeExamSandbox();
    } finally {
      this.grading = false;
      release();
    }
  }

  /** The exam is over: its sandbox goes too. A failure is only logged; the result is already saved. */
  private async removeExamSandbox(): Promise<void> {
    await this.removeSandbox().catch((err: unknown) => this.logger.error({ err }, 'Removing the exam sandbox failed'));
  }

  private response(): ExamSessionResponse {
    const session = this.read().session;
    return { session: session ? this.view(session) : null, starting: this.starting };
  }

  private view(s: StoredSession): ExamSessionView {
    const mock = this.mockOf(s.mock);
    const remaining = Math.max(0, Math.floor((Date.parse(s.deadlineAt) - this.now().getTime()) / 1000));
    return {
      id: s.id,
      mock: s.mock,
      title: mock.title,
      startedAt: s.startedAt,
      deadlineAt: s.deadlineAt,
      remainingSeconds: s.status === 'active' ? remaining : 0,
      status: s.status,
      current: s.current,
      incidents: mock.labs.map((lab, i) => ({
        slot: i + 1,
        lab: lab.id,
        title: lab.title,
        module: lab.module,
        weight: mock.incidents[i]!.weight,
        objectives: lab.objectives,
        brief: lab.lesson,
        nodes: lab.topology?.nodes ?? [],
        lastCheck: s.lastChecks[lab.id] ?? null,
      })),
      result: s.result,
    };
  }

  private activeSession(file: ExamFile): StoredSession {
    if (file.session?.status !== 'active') throw examNotActive();
    return file.session;
  }

  private mockOf(id: string): LoadedMock {
    const mock = this.getMocks().find((m) => m.id === id);
    if (!mock) {
      this.logger.error({ mock: id }, 'The exam session names a mock that is no longer in labs/mock/');
      throw examStateUnreadable();
    }
    return mock;
  }

  private incidentOf(mock: LoadedMock, labId: string): LoadedLab {
    const lab = mock.labs.find((l) => l.id === labId);
    if (!lab) throw examIncidentNotFound(labId);
    return lab;
  }

  private lockOrBusy(): () => void {
    try {
      return acquireSandboxLock();
    } catch (err) {
      if (err instanceof LabBusyError) throw examBusy();
      throw err;
    }
  }

  private scheduleExpiry(session: StoredSession): void {
    this.clearTimer();
    const ms = Math.max(0, Date.parse(session.deadlineAt) - this.now().getTime());
    this.timer = setTimeout(() => void this.expireIfDue().catch((err: unknown) => this.logger.error({ err }, 'Exam expiry failed')), ms);
    this.timer.unref();
  }

  private retryExpiry(): void {
    this.clearTimer();
    this.timer = setTimeout(() => void this.expireIfDue().catch((err: unknown) => this.logger.error({ err }, 'Exam expiry failed')), BUSY_RETRY_MS);
    this.timer.unref();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Reads the exam file; a missing file is an empty one. Any other problem: 503, and the file is left alone. */
  private read(): ExamFile {
    let text: string;
    try {
      const st = fs.lstatSync(this.file);
      if (!st.isFile()) throw new Error('not a regular file');
      if (st.size > MAX_EXAM_FILE_BYTES) throw new Error(`larger than ${MAX_EXAM_FILE_BYTES} bytes`);
      text = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { version: EXAM_FILE_VERSION, session: null, results: [] };
      this.logger.error({ err }, 'Exam file unreadable');
      throw examStateUnreadable();
    }
    let parsed: ReturnType<typeof ExamFile.safeParse>;
    try {
      parsed = ExamFile.safeParse(JSON.parse(text));
    } catch (err) {
      this.logger.error({ err }, 'Exam file is not valid JSON');
      throw examStateUnreadable();
    }
    if (!parsed.success) {
      this.logger.error({ issue: parsed.error.issues[0] }, 'Exam file has an unexpected shape');
      throw examStateUnreadable();
    }
    return this.dropOrphan(parsed.data);
  }

  /**
   * A session whose mock left labs/mock/ can be neither shown nor graded, and would keep the gate shut
   * forever. It ends like Abandon: no result, terminals closed, sandbox removed.
   */
  private dropOrphan(file: ExamFile): ExamFile {
    const session = file.session;
    if (!session || this.getMocks().some((m) => m.id === session.mock)) return file;
    this.logger.error({ mock: session.mock, status: session.status }, 'The exam session names a mock that is no longer in labs/mock/; ending it');
    const next = { ...file, session: null };
    this.write(next);
    if (session.status === 'active') {
      this.clearTimer();
      // Take the lock in this same tick, before any await: the gate opened with the write above, and a
      // lab Start that got the lock in between would otherwise lose its fresh sandbox to this cleanup.
      // A lock already held means such a Start (or Check) runs and owns the sandbox, so do not remove it.
      let release: (() => void) | undefined;
      try {
        release = acquireSandboxLock();
      } catch (err) {
        if (!(err instanceof LabBusyError)) throw err;
      }
      this.orphanCleanup = (async () => {
        await Promise.resolve(this.closeTerminals()).catch((err: unknown) => this.logger.error({ err }, 'Closing terminals failed'));
        if (!release) return;
        try {
          await this.removeExamSandbox();
        } finally {
          release();
        }
      })().catch((err: unknown) => this.logger.error({ err }, 'Ending the orphaned exam session failed'));
    }
    return next;
  }

  private write(data: ExamFile): void {
    try {
      writeJsonFileAtomic(this.file, data);
    } catch (err) {
      this.logger.error({ err }, 'Exam file write failed');
      throw examStateUnreadable();
    }
  }
}

// ponytail: keeps the newest attempts so the file stays far below the 5 MiB read limit; attempt numbers shift after 100, store an attempt id if history must be permanent.
const MAX_RESULTS = 100;

/** Unrounded comparison, minus float noise: 69.9955 fails 70, a sum that should be exactly 70 (69.99999999999999) passes. */
export function reachesThreshold(rawScore: number, passPercent: number): boolean {
  return Math.round(rawScore * 1e6) / 1e6 >= passPercent;
}

/** Two decimals, rounded down after dropping float noise: a failing 69.9955 shows 69.99, never 70 (AC7). */
export function floorScore(n: number): number {
  return Math.floor(Math.round(n * 1e6) / 1e4) / 100;
}

let defaultEngine: ExamEngine | undefined;

export function getExamEngine(): ExamEngine {
  defaultEngine ??= new ExamEngine();
  return defaultEngine;
}

export function setExamEngine(engine: ExamEngine): void {
  defaultEngine = engine;
}

export function resetExamEngine(): void {
  defaultEngine = undefined;
}
