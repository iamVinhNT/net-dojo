import { assertOwnedName, executeDocker, ProcessError } from '../docker/index.js';
import {
  DEFAULT_WORKSTATION_CONTAINER,
  ENVOY_GATEWAY_MANIFEST_CONTAINER_PATH,
  WORKSTATION_KUBECONFIG_MOUNT,
  WORKSTATION_USER,
} from './workstation.js';

export const WORKSTATION_KUBECTL_BIN = '/usr/local/bin/kubectl';
export const ENVOY_GATEWAY_NAMESPACE = 'envoy-gateway-system';
export const ENVOY_GATEWAY_DEPLOYMENT = 'envoy-gateway';
export const DEFAULT_GATEWAY_WAIT_TIMEOUT_MS = 180_000;

export interface InstallEnvoyGatewayOptions {
  container?: string;
  waitTimeoutMs?: number;
  signal?: AbortSignal;
  onLog?: (msg: string) => void;
}

export function buildEnvoyGatewayApplyArgv(container: string = DEFAULT_WORKSTATION_CONTAINER): string[] {
  assertOwnedName(container);
  return [
    'exec',
    '--user',
    WORKSTATION_USER,
    container,
    WORKSTATION_KUBECTL_BIN,
    '--kubeconfig',
    WORKSTATION_KUBECONFIG_MOUNT,
    'apply',
    '--server-side',
    '-f',
    ENVOY_GATEWAY_MANIFEST_CONTAINER_PATH,
  ];
}

export function buildEnvoyGatewayWaitArgv(
  container: string = DEFAULT_WORKSTATION_CONTAINER,
  waitTimeoutSec: number = Math.ceil(DEFAULT_GATEWAY_WAIT_TIMEOUT_MS / 1000),
): string[] {
  assertOwnedName(container);
  return [
    'exec',
    '--user',
    WORKSTATION_USER,
    container,
    WORKSTATION_KUBECTL_BIN,
    '--kubeconfig',
    WORKSTATION_KUBECONFIG_MOUNT,
    '-n',
    ENVOY_GATEWAY_NAMESPACE,
    'wait',
    '--for=condition=Available',
    `deployment/${ENVOY_GATEWAY_DEPLOYMENT}`,
    `--timeout=${waitTimeoutSec}s`,
  ];
}

function formatDockerError(err: unknown): string {
  if (err instanceof ProcessError) {
    const detail = err.stderr.trim() || err.stdout.trim();
    return detail ? `${err.message}: ${detail}` : err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Installs Envoy Gateway into the kind cluster from the manifest baked into the workstation image
 * (C-D7: kubectl runs only inside the workstation container with read-only kubeconfig).
 * Idempotent: safe to run on a cluster that already has Envoy Gateway installed.
 */
export async function installEnvoyGateway(options: InstallEnvoyGatewayOptions = {}): Promise<void> {
  const container = options.container ?? DEFAULT_WORKSTATION_CONTAINER;
  assertOwnedName(container);

  const waitTimeoutMs = Math.max(1_000, Math.min(options.waitTimeoutMs ?? DEFAULT_GATEWAY_WAIT_TIMEOUT_MS, 600_000));
  const waitTimeoutSec = Math.ceil(waitTimeoutMs / 1000);

  options.onLog?.('Applying Envoy Gateway manifest...');
  try {
    await executeDocker(buildEnvoyGatewayApplyArgv(container), {
      timeoutMs: 120_000,
      signal: options.signal,
    });
  } catch (err) {
    throw new Error(
      `Failed to apply Envoy Gateway manifest in workstation "${container}": ${formatDockerError(err)}`,
      { cause: err },
    );
  }

  options.onLog?.(`Waiting for deployment/${ENVOY_GATEWAY_DEPLOYMENT} in ${ENVOY_GATEWAY_NAMESPACE}...`);
  try {
    await executeDocker(buildEnvoyGatewayWaitArgv(container, waitTimeoutSec), {
      timeoutMs: waitTimeoutMs + 15_000,
      signal: options.signal,
    });
  } catch (err) {
    throw new Error(
      `Envoy Gateway deployment/${ENVOY_GATEWAY_DEPLOYMENT} in ${ENVOY_GATEWAY_NAMESPACE} did not become Available within ${waitTimeoutSec}s: ${formatDockerError(err)}`,
      { cause: err },
    );
  }
}
