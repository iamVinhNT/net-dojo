import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The API lint boundary (AC26) is written for ESM TypeScript. A .cts file compiles to CommonJS,
// where `require` and `module` exist, and .js/.tsx/.mts files are easy to leave outside a glob.
// ponytail: lint is a guardrail against careless code, not a security boundary; deliberate
// bypasses remain possible, so changes to process execution still get a sandbox-isolation review.
const root = path.resolve(import.meta.dirname, '../..');
const apiSrc = path.join(root, 'apps/api/src');
const ALLOWED = new Set(['.ts', '.md']);

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p) : [p];
  });
}

describe('apps/api/src file types (AC26)', () => {
  it('contains only .ts sources (plus docs)', () => {
    const odd = listFiles(apiSrc)
      .filter((f) => !ALLOWED.has(path.extname(f)))
      .map((f) => path.relative(root, f));
    expect(odd).toEqual([]);
  });
});
