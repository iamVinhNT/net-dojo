import { randomBytes } from 'node:crypto';
import { run, sandboxImage, skipDocker } from './helpers/sandbox.js';

// Task 3 / Task 4 (PRD AC5): keep two foreign decoy containers alive across the entire
// integration suite and assert at teardown that nothing in the suite touched them.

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

  return async () => {
    const missing: string[] = [];
    try {
      for (const name of decoys) {
        const res = await run('docker', ['container', 'inspect', '--format', '{{.Name}}', name]);
        if (res.code !== 0 || res.stdout.trim() !== `/${name}`) {
          missing.push(name);
        }
      }
    } finally {
      for (const name of decoys) {
        await run('docker', ['rm', '-f', name]).catch(() => {});
      }
    }
    if (missing.length > 0) {
      throw new Error(`globalSetup teardown: decoy container(s) were removed or altered: ${missing.join(', ')}`);
    }
  };
}
