import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { binDir, findRepoRoot, sandboxImageTagPath } from '../config/paths.js';
import { SANDBOX_IMAGE_REPO, contextHash } from '../env/sandbox-image.js';
import { executeDocker } from '../docker/runner.js';
import { runStream } from '../tools/exec.js';

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

/** Returns ttyd from .data/bin, downloading it once; the sha256 must match images/sandbox/ttyd.sha256. */
async function pinnedTtyd(context: string): Promise<Buffer> {
  const [want, url] = fs.readFileSync(path.join(context, 'ttyd.sha256'), 'utf8').trim().split(/\s+/);
  if (!want || !url || !/^[0-9a-f]{64}$/.test(want) || !url.startsWith('https://')) {
    throw new Error('images/sandbox/ttyd.sha256 must hold "<sha256>  <https url>"');
  }
  const cached = path.join(binDir(), `ttyd-${want.slice(0, 12)}`);
  if (fs.existsSync(cached)) {
    const buf = fs.readFileSync(cached);
    if (sha256(buf) === want) return buf;
    fs.rmSync(cached);
  }
  console.log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf);
  if (got !== want) throw new Error(`ttyd sha256 mismatch: got ${got}, want ${want}`);
  fs.mkdirSync(binDir(), { recursive: true });
  fs.writeFileSync(cached, buf);
  return buf;
}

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
