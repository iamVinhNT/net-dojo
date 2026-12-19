import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findRepoRoot, sandboxImageTagPath } from '../config/paths.js';
import { SANDBOX_IMAGE_REPO, contextHash } from '../env/sandbox-image.js';
import { pinnedTtyd } from '../env/ttyd.js';
import { executeDocker } from '../docker/runner.js';
import { runStream } from '../tools/exec.js';

const context = path.join(findRepoRoot(), 'images', 'sandbox');
const image = `${SANDBOX_IMAGE_REPO}:${contextHash(context)}`;
try {
  await executeDocker(['image', 'inspect', '--format', '{{.Id}}', image]);
  console.log(`sandbox image ${image} already built`);
} catch {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-sandbox-'));
  try {
    fs.cpSync(context, staging, { recursive: true });
    fs.mkdirSync(path.join(staging, 'bin'));
    fs.writeFileSync(path.join(staging, 'bin', 'ttyd'), await pinnedTtyd(context), { mode: 0o755 });
    console.log(`building ${image} (needs the network the first time)`);
    await runStream('docker', ['--context', 'default', 'build', '--tag', image, staging], {
      timeoutMs: 30 * 60_000,
      onStdout: (line) => console.log(line),
      onStderr: (line) => console.error(line),
    }); // rejects with ProcessError on a non-zero exit
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
const tagFile = sandboxImageTagPath();
fs.mkdirSync(path.dirname(tagFile), { recursive: true });
fs.writeFileSync(`${tagFile}.tmp`, `${image}\n`);
fs.renameSync(`${tagFile}.tmp`, tagFile);
console.log(`wrote ${tagFile}`);
