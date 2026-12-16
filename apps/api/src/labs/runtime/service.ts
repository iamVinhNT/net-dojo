import type {
  Check,
  Lab,
  LabAttempt,
  LabCheckResponse,
  ProgressFile,
} from '@net-dojo/shared';
import { progressFile } from '../../config/paths.js';
import {
  SANDBOX_CONTAINER,
  sandboxState,
  startSandbox,
  type SandboxState,
  type SandboxTargetOptions,
} from '../../env/sandbox.js';
import { ProgressStore, type ProgressLogger } from '../../progress/index.js';
import {
  createDockerNodeRunner,
  evaluateChecks,
  type EvaluateOptions,
  type EvaluationResult,
  type NodeRunner,
} from '../evaluator/index.js';
import { getLoadedLabs, type LoadedLab } from '../loader/index.js';
import {
  EnvNotReadyError,
  InvalidHintLevelError,
  LabNotFoundError,
  LabNotStartedError,
  LabSetupFailedError,
} from './errors.js';
import { withSandboxLock } from './lock.js';
import { AttemptStore } from './store.js';

export interface SandboxOps {
  containerName: string;
  startSandbox: (lab: Lab, opts?: SandboxTargetOptions) => Promise<void>;
  sandboxState?: (opts?: SandboxTargetOptions) => Promise<SandboxState>;
}

export type EvaluateChecksFn = (
  checks: readonly Check[],
  runner: NodeRunner,
  opts?: EvaluateOptions,
) => Promise<EvaluationResult>;

export type CreateRunnerFn = (
  containerName: string,
) => NodeRunner;

export interface LabRuntimeOptions {
  getLabs?: () => readonly LoadedLab[];
  progress?: ProgressStore;
  sandbox?: SandboxOps;
  evaluateChecks?: EvaluateChecksFn;
  createNodeRunner?: CreateRunnerFn;
  now?: () => Date;
  logger?: ProgressLogger;
  onBeforeSandboxRecreate?: () => Promise<void> | void;
}

export class LabRuntime {
  private readonly getLabs: () => readonly LoadedLab[];
  private readonly progress: ProgressStore;
  private readonly sandbox: SandboxOps;
  private readonly evaluate: EvaluateChecksFn;
  private readonly createRunner: CreateRunnerFn;
  private readonly now: () => Date;
  private readonly logger: ProgressLogger;
  private onBeforeSandboxRecreate: () => Promise<void> | void;
  private readonly attempts = new AttemptStore();

  constructor(options: LabRuntimeOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger ?? {
      error: (obj, msg) => console.error(msg, obj),
    };
    this.getLabs = options.getLabs ?? getLoadedLabs;
    this.progress =
      options.progress ??
      new ProgressStore(progressFile(), { now: this.now, logger: this.logger });
    this.sandbox = options.sandbox ?? {
      containerName: SANDBOX_CONTAINER,
      startSandbox,
      sandboxState,
    };
    this.evaluate = options.evaluateChecks ?? evaluateChecks;
    this.createRunner = options.createNodeRunner ?? createDockerNodeRunner;
    this.onBeforeSandboxRecreate =
      options.onBeforeSandboxRecreate ?? (() => defaultOnBeforeSandboxRecreate());
  }

  setOnBeforeSandboxRecreate(fn: () => Promise<void> | void): void {
    this.onBeforeSandboxRecreate = fn;
  }

  getContainerName(): string {
    return this.sandbox.containerName;
  }

  getActiveLab(): LoadedLab | null {
    const activeId = this.attempts.getActiveLabId();
    if (!activeId) return null;
    return this.getLabs().find((l) => l.id === activeId) ?? null;
  }

  private findLab(labId: string): LoadedLab {
    const lab = this.getLabs().find((l) => l.id === labId);
    if (!lab) {
      throw new LabNotFoundError(labId);
    }
    return lab;
  }

  getProgressState(labId: string): { passed: boolean; assisted: boolean; attempt: LabAttempt } {
    const dur = this.progress.getLab(labId);
    return {
      passed: dur?.passedAt !== undefined,
      assisted: dur?.assisted ?? false,
      attempt: this.attempts.getAttempt(labId),
    };
  }

  getProgressFile(): ProgressFile {
    return this.progress.getAll();
  }

  onSandboxDeleted(): void {
    this.attempts.onSandboxDeleted();
  }

  async startLab(labId: string): Promise<{ attempt: LabAttempt }> {
    const lab = this.findLab(labId);
    if (lab.env !== 'sandbox') {
      throw new EnvNotReadyError(`Environment "${lab.env}" is not ready yet`);
    }

    return withSandboxLock(async () => {
      try {
        await this.onBeforeSandboxRecreate();
        await this.sandbox.startSandbox(lab);
      } catch (err) {
        const state = this.sandbox.sandboxState
          ? await this.sandbox.sandboxState({ containerName: this.sandbox.containerName }).catch(() => null)
          : null;
        if (state?.state !== 'running') {
          this.attempts.failStart(lab.id);
        }
        this.logger.error({ err, labId: lab.id }, 'Lab sandbox setup failed');
        throw new LabSetupFailedError('Lab sandbox setup failed');
      }
      const attempt = this.attempts.startAttempt(lab.id, this.now());
      return { attempt };
    });
  }

  async checkLab(labId: string): Promise<LabCheckResponse> {
    const lab = this.findLab(labId);

    return withSandboxLock(async () => {
      if (this.attempts.getActiveLabId() !== lab.id) {
        throw new LabNotStartedError();
      }

      const runner = this.createRunner(this.sandbox.containerName);
      const evaluation = await this.evaluate(lab.checks, runner);
      const hasError = evaluation.checks.some((c) => Boolean(c.error));
      const allPassed =
        !hasError && evaluation.allPassed && evaluation.checks.every((c) => c.passed && !c.error);

      const attempt = this.attempts.recordCheck(lab.id, allPassed, evaluation.checks);
      const assisted = attempt.hintLevel > 0 || attempt.solutionShown;
      const progressSaved = hasError
        ? false
        : this.progress.recordCheck(lab.id, { passed: allPassed, assisted });

      return {
        allPassed,
        checks: evaluation.checks,
        attempt,
        progressSaved,
      };
    });
  }

  async resetLab(labId: string): Promise<{ attempt: LabAttempt }> {
    const lab = this.findLab(labId);

    return withSandboxLock(async () => {
      if (this.attempts.getActiveLabId() !== lab.id) {
        throw new LabNotStartedError();
      }

      try {
        await this.onBeforeSandboxRecreate();
        await this.sandbox.startSandbox(lab);
      } catch (err) {
        const state = this.sandbox.sandboxState
          ? await this.sandbox.sandboxState({ containerName: this.sandbox.containerName }).catch(() => null)
          : null;
        if (state?.state !== 'running') {
          this.attempts.failStart(lab.id);
        }
        this.logger.error({ err, labId: lab.id }, 'Lab sandbox reset failed');
        throw new LabSetupFailedError('Lab sandbox reset failed');
      }

      const attempt = this.attempts.resetAttempt(lab.id, this.now());
      return { attempt };
    });
  }

  getHint(labId: string, level: number): { level: number; hint: string; attempt: LabAttempt } {
    const lab = this.findLab(labId);
    const current = this.attempts.getAttempt(lab.id);
    if (!Number.isInteger(level) || level < 1 || level > 3 || level > current.hintLevel + 1) {
      throw new InvalidHintLevelError(
        `Hint level ${level} is not allowed (current hintLevel is ${current.hintLevel})`,
      );
    }
    const hint = lab.hints[level - 1];
    if (hint === undefined) {
      throw new InvalidHintLevelError(`Hint level ${level} does not exist for lab "${lab.id}"`);
    }
    const attempt = this.attempts.recordHint(lab.id, level);
    return { level, hint, attempt };
  }

  getSolution(labId: string): { explanation: string; attempt: LabAttempt } {
    const lab = this.findLab(labId);
    const attempt = this.attempts.recordSolution(lab.id);
    return {
      explanation: lab.solution.explanation,
      attempt,
    };
  }
}

let defaultRuntime: LabRuntime | undefined;
let defaultOnBeforeSandboxRecreate: () => Promise<void> | void = () => {};

/** Runs the hook that closes terminal sessions before the sandbox is recreated (set by the server). */
export function runDefaultOnBeforeSandboxRecreate(): Promise<void> | void {
  return defaultOnBeforeSandboxRecreate();
}

export function setDefaultOnBeforeSandboxRecreate(fn: () => Promise<void> | void): void {
  defaultOnBeforeSandboxRecreate = fn;
}

export function getLabRuntime(): LabRuntime {
  if (!defaultRuntime) {
    defaultRuntime = new LabRuntime();
  }
  return defaultRuntime;
}

export function setLabRuntime(runtime: LabRuntime): void {
  defaultRuntime = runtime;
}

export function resetLabRuntime(): void {
  defaultRuntime = undefined;
}
