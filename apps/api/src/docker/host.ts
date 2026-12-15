/**
 * The single local-only rule for DOCKER_HOST, shared by the process execution boundary
 * (tools/exec.ts, so kind and docker both obey it), the docker wrapper and preflight.
 * Leaf module: it imports nothing from the app, so tools/exec.ts can use it without a cycle.
 *
 * Why: volume and bind mounts refer to the local machine, and `kind get clusters` lists the
 * clusters of whichever daemon DOCKER_HOST selects. A remote daemon could therefore be
 * targeted by `kind delete cluster --name net-dojo-k8s`.
 */

export const DOCKER_HOST_NOT_LOCAL = 'DOCKER_HOST_NOT_LOCAL';

const LOCAL_DOCKER_HOST_REGEX = /^unix:\/\/\S+$/;

export class DockerHostError extends Error {
  readonly code = DOCKER_HOST_NOT_LOCAL;

  constructor(host: string) {
    // Never echo the value: a tcp:// or ssh:// URL may carry credentials.
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(host)?.[1]?.toLowerCase() ?? 'unrecognised';
    super(
      `${DOCKER_HOST_NOT_LOCAL}: DOCKER_HOST must be a local unix socket (got scheme "${scheme}"). ` +
        'Remote daemons are not supported because volume and bind mounts refer to the local machine.'
    );
    this.name = 'DockerHostError';
  }
}

/** True for an unset or empty DOCKER_HOST and for a unix:// socket; false for anything else. */
export function isLocalDockerHost(host: string | undefined): boolean {
  if (host === undefined || host === '') return true;
  return LOCAL_DOCKER_HOST_REGEX.test(host);
}

/** Throws DockerHostError when `host` is set to anything but a local unix socket. */
export function assertLocalDockerHost(host: string | undefined): void {
  if (!isLocalDockerHost(host)) {
    throw new DockerHostError(host ?? '');
  }
}
