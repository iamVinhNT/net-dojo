import { KindClusterName } from '@net-dojo/shared';
import { executeDocker } from './runner.js';
import { ProcessError } from '../tools/exec.js';

export { DockerHostError, DOCKER_HOST_NOT_LOCAL, isLocalDockerHost, assertLocalDockerHost } from './host.js';
export { executeDocker, setDockerRunner, resetDockerRunner, type DockerRunner } from './runner.js';
export { ProcessError };

/**
 * Every Docker object the app may create or delete (AGENTS.md invariants). Nothing else is ever
 * removed, `prune` is never called, and names are compared exactly, never by prefix.
 */
export const OWNED_NAMES = [
  'net-dojo-sandbox',
  'net-dojo-net',
  'net-dojo-dind',
  'net-dojo-dind-cache',
  'net-dojo-dind-net',
  'net-dojo-kind',
  'net-dojo-workstation',
] as const;
export type OwnedName = (typeof OWNED_NAMES)[number];

/** Names integration tests generate; still inside the net-dojo- namespace, never the real sandbox. */
const TEST_NAME = /^net-dojo-test-[a-z0-9][a-z0-9-]{0,40}$/;

export class ForeignNameError extends Error {
  constructor() {
    super('Refused: Net Dojo only touches Docker objects it named itself (net-dojo-*)');
    this.name = 'ForeignNameError';
  }
}

export function isOwnedName(name: string): boolean {
  return (OWNED_NAMES as readonly string[]).includes(name) || TEST_NAME.test(name);
}

export function assertOwnedName(name: string): void {
  if (!isOwnedName(name)) throw new ForeignNameError();
}

/**
 * Kind clusters the app may create or delete (C-D3): the real `net-dojo-k8s` and test clusters
 * `net-dojo-test-k8s-<run>`. Kind names their nodes `<cluster>-control-plane|worker*`; the app
 * never removes those containers itself, only through `kind delete cluster --name <cluster>`.
 */
export function isOwnedClusterName(name: string): boolean {
  return KindClusterName.safeParse(name).success;
}

export function assertOwnedClusterName(name: string): void {
  if (!isOwnedClusterName(name)) throw new ForeignNameError();
}

export type DockerResourceKind = 'container' | 'network' | 'volume' | 'image';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches Docker CLI/daemon absence errors for the exact resource kind and name, covering both
 * classic "No such <kind>" and Docker 29 "<kind> <name> not found" messages.
 * Never matches a bare "not found" or a different resource kind (e.g. "image ... not found").
 */
export function isDockerNotFound(
  stderr: string,
  kind: DockerResourceKind,
  name: string,
): boolean {
  const noSuch = new RegExp(`\\bNo such (?:${kind}|object)\\b`, 'i');
  if (noSuch.test(stderr)) return true;
  if (name.length === 0) return false;
  const exactNotFound = new RegExp(`\\b${kind} ${escapeRegExp(name)} not found\\b`, 'i');
  return exactNotFound.test(stderr);
}

export type ContainerState = 'running' | 'stopped' | 'absent';

/** State of a container the app owns, matched by exact name. */
export async function containerState(name: string): Promise<ContainerState> {
  assertOwnedName(name);
  try {
    const res = await executeDocker(['container', 'inspect', '--format', '{{.Name}} {{.State.Running}}', name], {
      timeoutMs: 15_000,
    });
    const [gotName, running] = res.stdout.trim().split(' ');
    // `docker inspect x` also matches an id prefix: only the exact name counts.
    if (gotName !== `/${name}`) return 'absent';
    return running === 'true' ? 'running' : 'stopped';
  } catch (err) {
    if (err instanceof ProcessError && isDockerNotFound(err.stderr, 'container', name)) return 'absent';
    throw err;
  }
}

/** Removes a container the app owns; a missing container is not an error. */
export async function removeContainer(name: string): Promise<void> {
  assertOwnedName(name);
  if ((await containerState(name)) === 'absent') return;
  // No --volumes: only volumes the app named itself are removed, each by its own exact name.
  await executeDocker(['container', 'rm', '--force', name], { timeoutMs: 60_000 });
}

/** Removes a network the app owns; a missing network is not an error. */
export async function removeNetwork(name: string): Promise<void> {
  assertOwnedName(name);
  try {
    const res = await executeDocker(['network', 'inspect', '--format', '{{.Name}}', name], { timeoutMs: 15_000 });
    if (res.stdout.trim() !== name) return;
  } catch (err) {
    if (err instanceof ProcessError && isDockerNotFound(err.stderr, 'network', name)) return;
    throw err;
  }
  await executeDocker(['network', 'rm', name], { timeoutMs: 60_000 });
}
