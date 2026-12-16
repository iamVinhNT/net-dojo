import { describe, expect, it } from 'vitest';
import { calculateContrastRatio } from '../src/lib/contrast.js';
import { terminalThemes } from '../src/components/terminal/theme.js';

describe('terminal xterm themes meet WCAG AA', () => {
  for (const mode of ['light', 'dark'] as const) {
    const t = terminalThemes[mode];
    it(`${mode}: foreground and ANSI colors are >= 4.5:1 on the background`, () => {
      const bg = t.background;
      const pairs: Array<[string, string]> = [
        ['foreground', t.foreground],
        ['red', t.red],
        ['green', t.green],
        ['yellow', t.yellow],
        ['blue', t.blue],
        ['magenta', t.magenta],
        ['cyan', t.cyan],
        ['brightRed', t.brightRed],
        ['brightGreen', t.brightGreen],
        ['brightYellow', t.brightYellow],
        ['brightBlue', t.brightBlue],
        ['brightMagenta', t.brightMagenta],
        ['brightCyan', t.brightCyan],
      ];
      for (const [name, fg] of pairs) {
        expect(calculateContrastRatio(bg, fg), `${mode} ${name} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${mode}: cursor is >= 3:1 on the background`, () => {
      expect(calculateContrastRatio(t.background, t.cursor)).toBeGreaterThanOrEqual(3);
    });

    it(`${mode}: selected text stays >= 4.5:1 on the selection color`, () => {
      expect(calculateContrastRatio(t.selectionBackground, t.foreground)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
