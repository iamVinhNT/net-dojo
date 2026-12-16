import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_DIR = path.resolve(import.meta.dirname, '../src');

const FORBIDDEN_TAILWIND_PALETTE =
  /\b(?:text|bg|border|ring|fill|stroke)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d+\b/g;

const FORBIDDEN_ABSOLUTE = /\b(?:text-white|bg-white|bg-black|text-black)\b/g;
const FORBIDDEN_SMALL_TEXT = /\btext-\[(?:10|11)px\]/g;

function walkFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(full));
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe('DESIGN.md token rules', () => {
  it('uses no raw Tailwind palette classes, pure white/black, or sub-12px text', () => {
    const violations: string[] = [];
    for (const file of walkFiles(SRC_DIR)) {
      const rel = path.relative(SRC_DIR, file);
      if (rel === 'components/terminal/theme.ts') continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const re of [FORBIDDEN_TAILWIND_PALETTE, FORBIDDEN_ABSOLUTE, FORBIDDEN_SMALL_TEXT]) {
        const matches = content.match(re);
        if (matches) {
          violations.push(`${rel}: ${matches.join(', ')}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
