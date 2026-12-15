import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contextHash } from '../src/env/sandbox-image.js';

function tmpContext(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-ctx-'));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

describe('contextHash', () => {
  it('is stable for the same content and changes with content or file names', () => {
    const a = contextHash(tmpContext({ Dockerfile: 'FROM x', 'bin/s': 'echo' }));
    expect(contextHash(tmpContext({ 'bin/s': 'echo', Dockerfile: 'FROM x' }))).toBe(a);
    expect(contextHash(tmpContext({ Dockerfile: 'FROM y', 'bin/s': 'echo' }))).not.toBe(a);
    expect(contextHash(tmpContext({ Dockerfile: 'FROM x', 'bin/t': 'echo' }))).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });
});
