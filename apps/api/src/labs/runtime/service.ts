import {
  ERROR_CODES,
  LabNamespace,
  type Check,
  type EnvState,
  type Lab,
  type LabAttempt,
  type LabCheckResponse,
  type ProgressFile,
  type Step,
} from '@net-dojo/shared';
import { progressFile } from '../../config/paths.js';
import { executeDocker, ProcessError, type ContainerState } from '../../docker/index.js';
import {
  DindError,
  dindState,
  ensureDind,
  resetDindWorkload,
  resolveDindNames,
  type DindNames,
  type DindStateOptions,
  type EnsureDindOptions,
} from '../../env/dind.js';
import { clusterState, DEFAULT_KIND_CLUSTER, DEFAULT_KIND_NETWORK } from '../../env/k8s.js';
import {
  DEFAULT_WORKSTATION_CONTAINER,
  workstationState,
} from '../../env/workstation.js';
import {
  DEFAULT_STEP_TIMEOUT_MS,
  MAX_STEP_TIMEOUT_MS,
  SANDBOX_CONTAINER,
  resolveStepTimeoutMs,
  sandboxState,
  startSandbox,
  type SandboxState,
  type SandboxTargetOptions,
} from '../../env/sandbox.js';
import { findRunningJobForEnv } from '../../jobs/index.js';
import { ProgressStore, type ProgressLogger } from '../../progress/index.js';
import {
  createDindRunner,
  createDockerNodeRunner,
  createWorkstationRunner,
  evaluateChecks,
  KUBECTL_BIN,
  WORKSTATION_KUBECONFIG_PATH,
  WORKSTATION_USER,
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
  LabRuntimeError,
  LabSetupFailedError,
} from './errors.js';
import { withSandboxLock } from './lock.js';
import { AttemptStore } from './store.js';

export interface SandboxOps {
  containerName: string;
  startSandbox: (lab: Lab, opts?: SandboxTargetOptions) => Promise<void>;
  sandboxState?: (opts?: SandboxTargetOptions) => Promise<SandboxState>;
}

export interface DindOps {
  names: DindNames;
  ensureDind: (names?: Partial<DindNames>, opts?: EnsureDindOptions) => Promise<void>;
  resetDindWorkload: (names?: Partial<DindNames>) => Promise<void>;
  dindState?: (names?: Partial<DindNames>, opts?: DindStateOptions) => Promise<EnvState>;
  runDindSteps?: (containerName: string, steps: readonly Step[]) => Promise<void>;
}

export interface K8sConfig {
  clusterName: string;
  networkName: string;
  workstationContainer: string;
}

export interface K8sOps extends K8sConfig {
  clusterState: () => Promise<EnvState>;
  workstationState: (container?: string) => Promise<ContainerState>;
  runWorkstationSteps?: (containerName: string, steps: readonly Step[]) => Promise<void>;
  resetNamespaces?: (containerName: string, namespaces: readonly string[]) => Promise<void>;
}

export { MAX_STEP_TIMEOUT_MS, resolveStepTimeoutMs };
export const DEFAULT_DIND_STEP_TIMEOUT_MS = DEFAULT_STEP_TIMEOUT_MS;
export const DEFAULT_K8S_STEP_TIMEOUT_MS = 120_000;

async function runContainerSteps(
  containerName: string,
  steps: readonly Step[],
  user?: string,
  defaultTimeoutMs = DEFAULT_DIND_STEP_TIMEOUT_MS,
): Promise<void> {
  const execPrefix = user ? ['exec', '--user', user, containerName] : ['exec', containerName];
  const execInputPrefix = user
    ? ['exec', '-i', '--user', user, containerName]
    : ['exec', '-i', containerName];
  for (const step of steps) {
    if ('file' in step) {
      await executeDocker([...execPrefix, 'mkdir', '-p', `/srv/lab/${step.node}`], {
        timeoutMs: 15_000,
      });
      await executeDocker(
        [...execInputPrefix, 'tee', `/srv/lab/${step.node}/${step.file}`],
        { input: step.content, timeoutMs: 15_000 },
      );
    } else {
      const timeoutMs = resolveStepTimeoutMs(step, defaultTimeoutMs);
      const timeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
      let wrapperMissing = false;
      try {
        await executeDocker(
          [...execPrefix, '/usr/bin/timeout', '-k', '5', String(timeoutSec), ...step.argv],
          { timeoutMs: timeoutMs + 10_000 },
        );
      } catch (err) {
        if (
          err instanceof ProcessError &&
          err.exitCode === 127 &&
          err.stderr.includes('/usr/bin/timeout') &&
          /executable file not found|no such file or directory/i.test(err.stderr)
        ) {
          wrapperMissing = true;
        } else if (err instanceof ProcessError && err.exitCode === 124) {
          throw new Error(`step timed out after ${timeoutSec} s`, { cause: err });
        } else if (err instanceof ProcessError && err.exitCode === 137) {
          throw new Error('step was killed (timeout or out of memory, exit 137)', { cause: err });
        } else {
          throw err;
        }
      }
      if (wrapperMissing) {
        console.warn(`/usr/bin/timeout missing in ${containerName}; retrying step without wrapper`);
        await executeDocker([...execPrefix, ...step.argv], { timeoutMs });
      }
    }
  }
}

/** Runs setup steps sequentially inside the dind container via `docker exec`. */
export async function runDindSteps(containerName: string, steps: readonly Step[]): Promise<void> {
  await runContainerSteps(containerName, steps, undefined, DEFAULT_DIND_STEP_TIMEOUT_MS);
}

/** Runs setup steps sequentially inside the workstation container as uid:gid 1000:1000. */
export async function runWorkstationSteps(containerName: string, steps: readonly Step[]): Promise<void> {
  await runContainerSteps(containerName, steps, WORKSTATION_USER, DEFAULT_K8S_STEP_TIMEOUT_MS);
}

/** Deletes and recreates only the declared `lab-*` namespaces using kubectl inside the workstation. */
export async function resetK8sNamespaces(
  containerName: string,
  namespaces: readonly string[],
): Promise<void> {
  for (const ns of namespaces) {
    const validated = LabNamespace.parse(ns);
    await executeDocker(
      [
        'exec',
        '--user',
        WORKSTATION_USER,
        containerName,
        KUBECTL_BIN,
        '--kubeconfig',
        WORKSTATION_KUBECONFIG_PATH,
        'delete',
        'namespace',
        validated,
        '--ignore-not-found',
        '--wait=true',
      ],
      { timeoutMs: 60_000 },
    );
    await executeDocker(
      [
        'exec',
        '--user',
        WORKSTATION_USER,
        containerName,
        KUBECTL_BIN,
        '--kubeconfig',
        WORKSTATION_KUBECONFIG_PATH,
        'create',
        'namespace',
        validated,
      ],
      { timeoutMs: 30_000 },
    );
  }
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
  dind?: DindOps;
  k8s?: K8sOps;
  evaluateChecks?: EvaluateChecksFn;
  createNodeRunner?: CreateRunnerFn;
  createDindRunner?: CreateRunnerFn;
  createWorkstationRunner?: CreateRunnerFn;
  now?: () => Date;
  logger?: ProgressLogger;
  onBeforeSandboxRecreate?: () => Promise<void> | void;
  onSandboxRecreated?: () => void;
}

export class LabRuntime {
  private readonly getLabs: () => readonly LoadedLab[];
  private readonly progress: ProgressStore;
  private readonly sandbox: SandboxOps;
  private readonly dind: DindOps;
  private readonly k8s: K8sOps;
  private readonly evaluate: EvaluateChecksFn;
  private readonly createRunner: CreateRunnerFn;
  private readonly createDindRunnerFn: CreateRunnerFn;
  private readonly createWorkstationRunnerFn: CreateRunnerFn;
  private readonly now: () => Date;
  private readonly logger: ProgressLogger;
  private onBeforeSandboxRecreate: () => Promise<void> | void;
  private onSandboxRecreated: () => void;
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
    this.dind = options.dind ?? {
      names: resolveDindNames(),
      ensureDind,
      resetDindWorkload,
      dindState,
    };
    this.k8s = options.k8s ?? {
      clusterName: DEFAULT_KIND_CLUSTER,
      networkName: DEFAULT_KIND_NETWORK,
      workstationContainer: DEFAULT_WORKSTATION_CONTAINER,
      clusterState: () => clusterState(),
      workstationState: (container = DEFAULT_WORKSTATION_CONTAINER) => workstationState(container),
    };
    this.evaluate = options.evaluateChecks ?? evaluateChecks;
    this.createRunner = options.createNodeRunner ?? createDockerNodeRunner;
    this.createDindRunnerFn = options.createDindRunner ?? createDindRunner;
    this.createWorkstationRunnerFn = options.createWorkstationRunner ?? createWorkstationRunner;
    this.onBeforeSandboxRecreate =
      options.onBeforeSandboxRecreate ?? (() => defaultOnBeforeSandboxRecreate());
    this.onSandboxRecreated =
      options.onSandboxRecreated ?? (() => defaultOnSandboxRecreated());
  }

  setOnBeforeSandboxRecreate(fn: () => Promise<void> | void): void {
    this.onBeforeSandboxRecreate = fn;
  }

  getContainerName(): string {
    return this.sandbox.containerName;
  }

  getDindNames(): DindNames {
    return this.dind.names;
  }

  getK8sConfig(): K8sConfig {
    return {
      clusterName: this.k8s.clusterName,
      networkName: this.k8s.networkName,
      workstationContainer: this.k8s.workstationContainer,
    };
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
    const env = this.getActiveLab()?.env;
    if (!env || env === 'sandbox') {
      this.attempts.onSandboxDeleted();
    }
  }

  onDindDeleted(): void {
    if (this.getActiveLab()?.env === 'dind') {
      this.attempts.onSandboxDeleted();
    }
  }

  onK8sDeleted(): void {
    if (this.getActiveLab()?.env === 'k8s') {
      this.attempts.onSandboxDeleted();
    }
  }

  async startLab(labId: string): Promise<{ attempt: LabAttempt }> {
    const lab = this.findLab(labId);
    if (lab.env === 'dind') {
      return this.startDindLab(lab);
    }
    if (lab.env === 'k8s') {
      return this.startK8sLab(lab);
    }
    if (lab.env !== 'sandbox') {
      throw new EnvNotReadyError(`Environment "${lab.env}" is not ready yet`);
    }

    return withSandboxLock(async () => {
      try {
        await this.onBeforeSandboxRecreate();
        await this.sandbox.startSandbox(lab);
        this.onSandboxRecreated();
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

  private assertNoK8sJobRunning(): void {
    const runningJob = findRunningJobForEnv('k8s');
    if (runningJob) {
      throw new LabRuntimeError(
        'A Kubernetes environment job is currently running. Wait for it to finish.',
        ERROR_CODES.JOB_RUNNING,
        409,
      );
    }
  }

  private async ensureK8sReady(): Promise<void> {
    this.assertNoK8sJobRunning();
    const [cluster, ws] = await Promise.all([
      this.k8s.clusterState(),
      this.k8s.workstationState(this.k8s.workstationContainer),
    ]);
    if (cluster.state !== 'running' || ws !== 'running') {
      throw new EnvNotReadyError(
        'Kubernetes cluster and workstation are not running. Create the cluster on the Environment page first.',
      );
    }
  }

  private async setupK8sLab(lab: LoadedLab): Promise<void> {
    await this.ensureK8sReady();
    const resetNsFn = this.k8s.resetNamespaces ?? resetK8sNamespaces;
    await resetNsFn(this.k8s.workstationContainer, lab.namespaces ?? []);
    const runStepsFn = this.k8s.runWorkstationSteps ?? runWorkstationSteps;
    await runStepsFn(this.k8s.workstationContainer, lab.setup.steps);
    this.assertNoK8sJobRunning();
  }

  private async startK8sLab(lab: LoadedLab): Promise<{ attempt: LabAttempt }> {
    return withSandboxLock(async () => {
      try {
        await this.ensureK8sReady();
        await this.onBeforeSandboxRecreate();
        const resetNsFn = this.k8s.resetNamespaces ?? resetK8sNamespaces;
        await resetNsFn(this.k8s.workstationContainer, lab.namespaces ?? []);
        const runStepsFn = this.k8s.runWorkstationSteps ?? runWorkstationSteps;
        await runStepsFn(this.k8s.workstationContainer, lab.setup.steps);
        this.assertNoK8sJobRunning();
      } catch (err) {
        if (err instanceof LabRuntimeError) {
          throw err;
        }
        this.logger.error({ err, labId: lab.id }, 'Lab k8s setup failed');
        throw new LabSetupFailedError('Lab k8s setup failed');
      }
      const attempt = this.attempts.startAttempt(lab.id, this.now());
      return { attempt };
    });
  }

  private async startDindLab(lab: LoadedLab): Promise<{ attempt: LabAttempt }> {
    return withSandboxLock(async () => {
      try {
        await this.onBeforeSandboxRecreate();
        await this.dind.ensureDind(this.dind.names);
        await this.dind.resetDindWorkload(this.dind.names);
        const runStepsFn = this.dind.runDindSteps ?? runDindSteps;
        await runStepsFn(this.dind.names.container, lab.setup.steps);
      } catch (err) {
        const state = this.dind.dindState
          ? await this.dind.dindState(this.dind.names).catch(() => null)
          : null;
        if (state?.state !== 'running') {
          this.attempts.failStart(lab.id);
        }
        this.logger.error({ err, labId: lab.id }, 'Lab dind setup failed');
        if (err instanceof DindError) {
          throw new LabRuntimeError(err.message, err.code, 500);
        }
        throw new LabSetupFailedError('Lab dind setup failed');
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

      const runner =
        lab.env === 'dind'
          ? this.createDindRunnerFn(this.dind.names.container)
          : lab.env === 'k8s'
            ? this.createWorkstationRunnerFn(this.k8s.workstationContainer)
            : this.createRunner(this.sandbox.containerName);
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
    if (lab.env === 'dind') {
      return this.resetDindLab(lab);
    }
    if (lab.env === 'k8s') {
      return this.resetK8sLab(lab);
    }

    return withSandboxLock(async () => {
      if (this.attempts.getActiveLabId() !== lab.id) {
        throw new LabNotStartedError();
      }

      try {
        await this.onBeforeSandboxRecreate();
        await this.sandbox.startSandbox(lab);
        this.onSandboxRecreated();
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

  private async resetDindLab(lab: LoadedLab): Promise<{ attempt: LabAttempt }> {
    return withSandboxLock(async () => {
      if (this.attempts.getActiveLabId() !== lab.id) {
        throw new LabNotStartedError();
      }

      try {
        await this.dind.resetDindWorkload(this.dind.names);
        const runStepsFn = this.dind.runDindSteps ?? runDindSteps;
        await runStepsFn(this.dind.names.container, lab.setup.steps);
      } catch (err) {
        const state = this.dind.dindState
          ? await this.dind.dindState(this.dind.names).catch(() => null)
          : null;
        if (state?.state !== 'running') {
          this.attempts.failStart(lab.id);
        }
        this.logger.error({ err, labId: lab.id }, 'Lab dind reset failed');
        if (err instanceof DindError) {
          throw new LabRuntimeError(err.message, err.code, 500);
        }
        throw new LabSetupFailedError('Lab dind reset failed');
      }

      const attempt = this.attempts.resetAttempt(lab.id, this.now());
      return { attempt };
    });
  }

  private async resetK8sLab(lab: LoadedLab): Promise<{ attempt: LabAttempt }> {
    return withSandboxLock(async () => {
      if (this.attempts.getActiveLabId() !== lab.id) {
        throw new LabNotStartedError();
      }

      try {
        await this.setupK8sLab(lab);
      } catch (err) {
        if (err instanceof LabRuntimeError) {
          throw err;
        }
        this.logger.error({ err, labId: lab.id }, 'Lab k8s reset failed');
        throw new LabSetupFailedError('Lab k8s reset failed');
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
let defaultOnSandboxRecreated: () => void = () => {};

/** Runs the hook that closes terminal sessions before the sandbox is recreated (set by the server). */
export function runDefaultOnBeforeSandboxRecreate(): Promise<void> | void {
  return defaultOnBeforeSandboxRecreate();
}

export function setDefaultOnBeforeSandboxRecreate(fn: () => Promise<void> | void): void {
  defaultOnBeforeSandboxRecreate = fn;
}

export function setDefaultOnSandboxRecreated(fn: () => void): void {
  defaultOnSandboxRecreated = fn;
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
