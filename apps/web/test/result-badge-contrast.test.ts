import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { labColors } from '../src/components/lab/tokens.js';
import { calculateContrastRatio } from '../src/lib/contrast.js';

// AC8 of docs/specs/2026-12-17-stage-b-hardening.md: Result badges keep >= 4.5:1 at rest and inside a
// hovered row, in both themes. The badges sit on an opaque bg-card, so the row hover cannot change them.

const css = fs.readFileSync(path.resolve(import.meta.dirname, '../src/index.css'), 'utf8');

function vars(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)) out[m[1]!] = m[2]!;
  return out;
}

const themes = {
  light: vars(/:root\s*\{([^}]*)\}/.exec(css)![1]!),
  dark: vars(/\.dark\s*\{([^}]*)\}/.exec(css)![1]!),
};

const badges = [labColors.resultBadgePassed, labColors.resultBadgePartial, labColors.resultBadgeFailed];

describe('Result badges contrast (AC8)', () => {
  for (const [mode, v] of Object.entries(themes)) {
    it(`${mode}: text on the opaque card background is >= 4.5:1`, () => {
      for (const badge of badges) {
        expect(badge.className).toMatch(/\bbg-card\b/);
        const fg = /\btext-([a-z]+)\b/.exec(badge.className)![1]!;
        expect(calculateContrastRatio(v.card!, v[fg]!), `${mode} ${badge.className}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
