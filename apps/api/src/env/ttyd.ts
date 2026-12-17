import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { binDir } from '../config/paths.js';

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

/** Returns ttyd from .data/bin, downloading it once; the sha256 must match images/sandbox/ttyd.sha256. */
export async function pinnedTtyd(context: string): Promise<Buffer> {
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
