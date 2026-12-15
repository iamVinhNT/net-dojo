import { run, type RunOptions, type RunResult } from '../tools/exec.js';

export type DockerRunner = (
  cmd: string,
  args: string[],
  options?: RunOptions
) => Promise<RunResult>;

let activeDockerRunner: DockerRunner | null = null;

export function setDockerRunner(runner: DockerRunner | null): void {
  activeDockerRunner = runner;
}

export function resetDockerRunner(): void {
  activeDockerRunner = null;
}

/**
 * Executes the system `docker` command with argument array and environment.
 *
 * NOTE ON DOCKER PATH RESOLUTION:
 * `docker` is resolved from the system PATH, the single documented exception
 * to the pinned-tools rule because Docker is a host prerequisite.
 */
export async function executeDocker(
  args: string[],
  options?: RunOptions
): Promise<RunResult> {
  // Enforce --context default on every docker call (N12). Only a leading --context is the global
  // flag; one later in argv belongs to a command run inside a container.
  const fullArgs = args[0] === '--context' ? args : ['--context', 'default', ...args];

  if (activeDockerRunner) {
    return activeDockerRunner('docker', fullArgs, options);
  }
  return run('docker', fullArgs, options);
}
