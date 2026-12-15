import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Image name of the network sandbox; the tag is a hash of images/sandbox (docs/ARCHITECTURE.md "Stack"). */
export const SANDBOX_IMAGE_REPO = 'net-dojo-sandbox';

/** Hash of every file in a build context, by sorted relative path: the same content gives the same tag. */
export function contextHash(dir: string): string {
  const hash = createHash('sha256');
  const files = fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
    .sort();
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(fs.readFileSync(path.join(dir, file)));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}
