// xterm.js colour themes in the Bạch Kim Hoàng Thổ palette. Every foreground/ANSI colour is >= 4.5:1
// on its background (checked by apps/web/test/terminal-theme-contrast.test.ts).
// Recorded exception: ANSI blue, magenta and cyan keep distinct hues for program output (ls, vim).

export interface TerminalTheme {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export const terminalThemes: Record<'light' | 'dark', TerminalTheme> = {
  dark: {
    background: '#1E1F21',
    foreground: '#EDEBE5',
    cursor: '#D9B466',
    cursorAccent: '#1E1F21',
    selectionBackground: '#5C4631',
    black: '#2A2B2E',
    red: '#E07A6C',
    green: '#7FB08B',
    yellow: '#E0A84A',
    blue: '#7AA7FF', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    magenta: '#D8A0FF', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    cyan: '#22D3EE', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    white: '#C9C8C3',
    brightBlack: '#A8A69F',
    brightRed: '#F09D91', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightGreen: '#A3CCA9', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightYellow: '#D9B466',
    brightBlue: '#A5C4FF', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightMagenta: '#E9C4FF', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightCyan: '#67E8F9', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightWhite: '#F4F2ED',
  },
  light: {
    background: '#FBFAF7',
    foreground: '#2A2B2E',
    cursor: '#86621F',
    cursorAccent: '#FBFAF7',
    selectionBackground: '#C9C8C3',
    black: '#2A2B2E',
    red: '#A33A2E',
    green: '#3F6B4A',
    yellow: '#8A5A12',
    blue: '#1D4ED8', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    magenta: '#86198F', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    cyan: '#0E6C7E', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    white: '#5E5D59',
    brightBlack: '#5E5D59',
    brightRed: '#A33A2E',
    brightGreen: '#3F6B4A',
    brightYellow: '#5C4631',
    brightBlue: '#1E40AF', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightMagenta: '#701A75', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightCyan: '#155E75', // brand-check: ignore (DESIGN.md recorded ANSI exception)
    brightWhite: '#2A2B2E',
  },
};
