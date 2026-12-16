import type { CheckResult, LabAttempt } from '@net-dojo/shared';

interface InternalAttempt {
  startedAt?: string;
  hintLevel: number;
  solutionShown: boolean;
  passed: boolean;
  lastResult?: CheckResult[];
}

/**
 * In-memory attempt state per lab. Only one lab can be active in the sandbox at a time;
 * after an API restart or sandbox deletion, no lab is active.
 */
export class AttemptStore {
  private readonly attempts = new Map<string, InternalAttempt>();
  private activeLabId: string | null = null;

  getActiveLabId(): string | null {
    return this.activeLabId;
  }

  getAttempt(labId: string): LabAttempt {
    const entry = this.attempts.get(labId);
    const isActive = this.activeLabId === labId;
    if (!entry) {
      return {
        started: false,
        hintLevel: 0,
        solutionShown: false,
        passed: false,
      };
    }
    return {
      started: isActive,
      ...(isActive && entry.startedAt !== undefined ? { startedAt: entry.startedAt } : {}),
      hintLevel: entry.hintLevel,
      solutionShown: entry.solutionShown,
      passed: isActive ? entry.passed : false,
      ...(isActive && entry.lastResult !== undefined ? { lastResult: entry.lastResult } : {}),
    };
  }

  private ensureEntry(labId: string): InternalAttempt {
    let entry = this.attempts.get(labId);
    if (!entry) {
      entry = { hintLevel: 0, solutionShown: false, passed: false };
      this.attempts.set(labId, entry);
    }
    return entry;
  }

  startAttempt(labId: string, now: Date = new Date()): LabAttempt {
    const entry = this.ensureEntry(labId);
    entry.startedAt = now.toISOString();
    entry.passed = false;
    entry.lastResult = undefined;
    this.activeLabId = labId;
    return this.getAttempt(labId);
  }

  failStart(labId: string): void {
    if (this.activeLabId === labId) {
      this.activeLabId = null;
    }
    const entry = this.attempts.get(labId);
    if (entry) {
      entry.passed = false;
      entry.lastResult = undefined;
    }
  }

  recordCheck(labId: string, allPassed: boolean, checks: CheckResult[]): LabAttempt {
    const entry = this.ensureEntry(labId);
    entry.passed = entry.passed || allPassed;
    entry.lastResult = checks;
    return this.getAttempt(labId);
  }

  resetAttempt(labId: string, now: Date = new Date()): LabAttempt {
    const entry = this.ensureEntry(labId);
    entry.startedAt = now.toISOString();
    entry.passed = false;
    entry.lastResult = undefined;
    this.activeLabId = labId;
    return this.getAttempt(labId);
  }

  recordHint(labId: string, level: number): LabAttempt {
    const entry = this.ensureEntry(labId);
    entry.hintLevel = Math.max(entry.hintLevel, level);
    return this.getAttempt(labId);
  }

  recordSolution(labId: string): LabAttempt {
    const entry = this.ensureEntry(labId);
    entry.solutionShown = true;
    return this.getAttempt(labId);
  }

  onSandboxDeleted(): void {
    this.activeLabId = null;
  }

  clear(): void {
    this.attempts.clear();
    this.activeLabId = null;
  }
}
