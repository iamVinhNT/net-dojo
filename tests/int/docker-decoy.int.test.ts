import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import { run, skipDocker, sandboxImage } from './helpers/sandbox.js';
import { removeContainer, removeNetwork, containerState, ForeignNameError } from '../../apps/api/src/docker/index.js';

// PRD AC5: the app's Docker helpers refuse every name they did not generate, and an owned-name
// cleanup leaves look-alike containers alone. The decoys get a random suffix, so this test can
// never hit a real Kube Dojo container; it removes only the exact names it created.

const hex = randomBytes(3).toString('hex');
const decoys = [`kube-dojo-decoy-${hex}`, `nodojo-decoy-${hex}`, `net-dojo-sandbox-decoy-${hex}`];
const owned = `net-dojo-test-decoy-${hex}`;

async function exists(name: string): Promise<boolean> {
  const r = await run('docker', ['container', 'inspect', '--format', '{{.Name}}', name]);
  return r.code === 0 && r.stdout.trim() === `/${name}`;
}

describe.skipIf(skipDocker)('Docker helpers leave foreign containers alone (decoy)', () => {
  beforeAll(async () => {
    const image = sandboxImage();
    for (const name of [...decoys, owned]) {
      const r = await run('docker', ['run', '-d', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL', image]);
      expect(r.code, r.stderr).toBe(0);
    }
  }, 60_000);

  afterAll(async () => {
    for (const name of [...decoys, owned]) await run('docker', ['rm', '-f', name]);
  });

  it('refuses to inspect, remove or remove the network of a decoy', async () => {
    for (const name of decoys) {
      await expect(containerState(name)).rejects.toBeInstanceOf(ForeignNameError);
      await expect(removeContainer(name)).rejects.toBeInstanceOf(ForeignNameError);
      await expect(removeNetwork(name)).rejects.toBeInstanceOf(ForeignNameError);
    }
  });

  it('removes its own container and leaves every decoy running', async () => {
    expect(await containerState(owned)).toBe('running');
    await removeContainer(owned);
    expect(await exists(owned)).toBe(false);
    expect(await containerState(owned)).toBe('absent');
    for (const name of decoys) expect(await exists(name), name).toBe(true);
  });
});
