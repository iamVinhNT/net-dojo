import { randomBytes } from 'node:crypto';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

// Task 3 / Task 4 (PRD AC5) & Stage A AC5: keep two foreign decoy containers alive and
// ensure `net-dojo-sandbox` (real or decoy) and `net-dojo-net` keep the exact same IDs across the suite.

export type DockerCmdRunner = (
  file: string,
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface SandboxGuardState {
  decoys: string[];
  sandboxIdBefore: string | undefined;
  createdDecoyId: string | undefined;
  netIdBefore: string | undefined;
}

async function inspectExactContainerId(
  name: string,
  exec: DockerCmdRunner = run,
): Promise<string | undefined> {
  const res = await exec('docker', ['container', 'inspect', '--format', '{{.Name}}\t{{.Id}}', name]);
  if (res.code !== 0) return undefined;
  const [gotName, gotId] = res.stdout.trim().split('\t');
  return gotName === `/${name}` && gotId ? gotId : undefined;
}

async function inspectExactNetworkId(
  name: string,
  exec: DockerCmdRunner = run,
): Promise<string | undefined> {
  const res = await exec('docker', ['network', 'inspect', '--format', '{{.Name}}\t{{.Id}}', name]);
  if (res.code !== 0) return undefined;
  const [gotName, gotId] = res.stdout.trim().split('\t');
  return gotName === name && gotId ? gotId : undefined;
}

export async function teardownSandboxGuard(
  state: SandboxGuardState,
  exec: DockerCmdRunner = run,
): Promise<void> {
  const missing: string[] = [];
  let sandboxError: string | undefined;
  let netError: string | undefined;
  try {
    for (const name of state.decoys) {
      const res = await exec('docker', ['container', 'inspect', '--format', '{{.Name}}', name]);
      if (res.code !== 0 || res.stdout.trim() !== `/${name}`) {
        missing.push(name);
      }
    }
    const sandboxIdAfter = await inspectExactContainerId('net-dojo-sandbox', exec);
    if (sandboxIdAfter !== state.sandboxIdBefore) {
      sandboxError = `net-dojo-sandbox ID changed or removed (before=${state.sandboxIdBefore ?? 'absent'}, after=${sandboxIdAfter ?? 'absent'}); do not use the app while test:int runs`;
    }
    const netIdAfter = await inspectExactNetworkId('net-dojo-net', exec);
    if (netIdAfter !== state.netIdBefore) {
      netError = `net-dojo-net ID changed or removed (before=${state.netIdBefore ?? 'absent'}, after=${netIdAfter ?? 'absent'}); do not use the app while test:int runs`;
    }
  } finally {
    for (const name of state.decoys) {
      await exec('docker', ['rm', '-f', name]).catch(() => {});
    }
    if (state.createdDecoyId) {
      await exec('docker', ['rm', '-f', state.createdDecoyId]).catch(() => {});
    }
  }
  if (missing.length > 0) {
    throw new Error(`globalSetup teardown: decoy container(s) were removed or altered: ${missing.join(', ')}`);
  }
  if (sandboxError) {
    throw new Error(`globalSetup teardown: ${sandboxError}`);
  }
  if (netError) {
    throw new Error(`globalSetup teardown: ${netError}`);
  }
}

export async function setup(): Promise<() => Promise<void>> {
  if (skipDocker) return async () => {};

  const hex = randomBytes(3).toString('hex');
  const decoys = [`kube-dojo-decoy-${hex}`, `unprefixed-decoy-${hex}`];
  const image = sandboxImage();

  for (const name of decoys) {
    const res = await run('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      name,
      '--network',
      'none',
      '--read-only',
      '--cap-drop',
      'ALL',
      image,
      '/usr/bin/sleep',
      '14400',
    ]);
    if (res.code !== 0) {
      for (const cleanupName of decoys) {
        await run('docker', ['rm', '-f', cleanupName]).catch(() => {});
      }
      throw new Error(`globalSetup failed to start decoy ${name}: ${res.stderr}`);
    }
  }

  const netIdBefore = await inspectExactNetworkId('net-dojo-net');
  let sandboxIdBefore = await inspectExactContainerId('net-dojo-sandbox');
  let createdDecoyId: string | undefined;
  if (!sandboxIdBefore) {
    const res = await run('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      'net-dojo-sandbox',
      '--network',
      'none',
      '--read-only',
      '--cap-drop',
      'ALL',
      image,
      '/usr/bin/sleep',
      '14400',
    ]);
    if (res.code !== 0) {
      for (const cleanupName of decoys) {
        await run('docker', ['rm', '-f', cleanupName]).catch(() => {});
      }
      throw new Error(`globalSetup failed to start net-dojo-sandbox decoy: ${res.stderr}`);
    }
    createdDecoyId = res.stdout.trim();
    sandboxIdBefore = createdDecoyId ? await inspectExactContainerId('net-dojo-sandbox') : undefined;
    if (!createdDecoyId || !sandboxIdBefore) {
      if (createdDecoyId) {
        await run('docker', ['rm', '-f', createdDecoyId]).catch(() => {});
      }
      for (const cleanupName of decoys) {
        await run('docker', ['rm', '-f', cleanupName]).catch(() => {});
      }
      throw new Error('globalSetup failed to inspect created net-dojo-sandbox decoy');
    }
  }

  return () =>
    teardownSandboxGuard({
      decoys,
      sandboxIdBefore,
      createdDecoyId,
      netIdBefore,
    });
}
