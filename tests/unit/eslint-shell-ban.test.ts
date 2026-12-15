import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { ESLint } from 'eslint';

const root = path.resolve(import.meta.dirname, '../..');
const eslint = new ESLint({ cwd: root });
// Lint as if the text lived in the API, so the repo config applies.
const filePath = path.join(root, 'apps/api/src/__lint_probe__.ts');

async function errors(code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.ruleId ?? 'fatal');
}

describe('ESLint shell ban (PRD AC35)', () => {
  it.each([
    ["import { exec } from 'node:child_process';\nexec('ls');", 'no-restricted-imports'],
    ["import { execSync } from 'child_process';\nexecSync('ls');", 'no-restricted-imports'],
    ["import * as cp from 'node:child_process';\ncp.exec('ls');", 'no-restricted-syntax'],
    ["import cp from 'node:child_process';\ncp.exec('ls');", 'no-restricted-syntax'],
    ["const cp = await import('node:child_process');\nexport { cp };", 'no-restricted-syntax'],
    ["import { spawn } from 'node:child_process';\nspawn('ls', [], { shell: true });", 'no-restricted-syntax'],
    ["import { execFile } from 'node:child_process';\nexecFile('ls', [], { shell: '/bin/sh' }, () => {});", 'no-restricted-syntax'],
    ["import { spawn } from 'node:child_process';\nspawn('ls', [], { 'shell': true });", 'no-restricted-syntax'],
    ["import { spawn } from 'node:child_process';\nspawn('ls', [], { ['shell']: true });", 'no-restricted-syntax'],
  ])('rejects %s', async (code, rule) => {
    expect(await errors(code)).toContain(rule);
  });

  it('accepts execFile and spawn with an argv array', async () => {
    const code =
      "import { execFile, spawn } from 'node:child_process';\n" +
      "execFile('docker', ['ps'], () => {});\n" +
      "spawn('docker', ['ps'], { shell: false });\n";
    expect(await errors(code)).toEqual([]);
  });
});
