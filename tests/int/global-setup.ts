import { randomBytes } from 'node:crypto';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

// Task 3 / Task 4 (PRD AC5) & Stage A AC5: keep two foreign decoy containers alive and
// ensure `net-dojo-sandbox` (real or decoy) keeps the exact same container ID across the suite.

async function inspectExactContainerId(name: string): Promise<string | undefined> {
  const res = await run('docker', ['container', 'inspect', '--format', '{{.Name}}\t{{.Id}}', name]);
  if (res.code !== 0) return undefined;
  const [gotName, gotId] = res.stdout.trim().split('\t');
  return gotName === `/${name}` && gotId ? gotId : undefined;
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
      '--name',
      name,
      '--network',
      'none',
      '--read-only',
      '--cap-drop',
      'ALL',
      image,
    ]);
    if (res.code !== 0) {
      for (const cleanupName of decoys) {
        await run('docker', ['rm', '-f', cleanupName]).catch(() => {});
      }
      throw new Error(`globalSetup failed to start decoy ${name}: ${res.stderr}`);
    }
  }

  let sandboxIdBefore = await inspectExactContainerId('net-dojo-sandbox');
  let createdSandboxDecoy = false;
  if (!sandboxIdBefore) {
    const res = await run('docker', [
      'run',
      '-d',
      '--name',
      'net-dojo-sandbox',
      '--network',
      'none',
      '--read-only',
      '--cap-drop',
      'ALL',
      image,
    ]);
    if (res.code !== 0) {
      for (const cleanupName of decoys) {
        await run('docker', ['rm', '-f', cleanupName]).catch(() => {});
      }
      throw new Error(`globalSetup failed to start net-dojo-sandbox decoy: ${res.stderr}`);
    }
    createdSandboxDecoy = true;
    sandboxIdBefore = await inspectExactContainerId('net-dojo-sandbox');
    if (!sandboxIdBefore) {
      await run('docker', ['rm', '-f', 'net-dojo-sandbox']).catch(() => {});
      for (const cleanupName of decoys) {
        await run('docker', ['rm', '-f', cleanupName]).catch(() => {});
      }
      throw new Error('globalSetup failed to inspect created net-dojo-sandbox decoy');
    }
  }

  return async () => {
    const missing: string[] = [];
    let sandboxError: string | undefined;
    try {
      for (const name of decoys) {
        const res = await run('docker', ['container', 'inspect', '--format', '{{.Name}}', name]);
        if (res.code !== 0 || res.stdout.trim() !== `/${name}`) {
          missing.push(name);
        }
      }
      const sandboxIdAfter = await inspectExactContainerId('net-dojo-sandbox');
      if (sandboxIdAfter !== sandboxIdBefore) {
        sandboxError = `net-dojo-sandbox ID changed or removed: before=${sandboxIdBefore}, after=${sandboxIdAfter ?? 'absent'}`;
      }
    } finally {
      for (const name of decoys) {
        await run('docker', ['rm', '-f', name]).catch(() => {});
      }
      if (createdSandboxDecoy) {
        await run('docker', ['rm', '-f', 'net-dojo-sandbox']).catch(() => {});
      }
    }
    if (missing.length > 0) {
      throw new Error(`globalSetup teardown: decoy container(s) were removed or altered: ${missing.join(', ')}`);
    }
    if (sandboxError) {
      throw new Error(`globalSetup teardown: ${sandboxError}`);
    }
  };
}
