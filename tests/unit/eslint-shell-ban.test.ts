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

  it.each([
    "import { execFile } from 'node:child_process';\nexecFile('ls', [], () => {});",
    "import { createRequire } from 'node:module';\ncreateRequire(import.meta.url)('node:child_process');",
    "const cp = process.getBuiltinModule('node:child_process');\nexport { cp };",
    "const cp = globalThis.process.getBuiltinModule('node:child_process');\nexport { cp };",
    "const p = process;\nexport const cp = p.getBuiltinModule('node:child_process');",
    "export const b = process.binding('spawn_sync');",
    "export const m = await import(`node:child_process`);",
    "const n = 'node:child_process';\nexport const m = await import(n);",
    "import { Worker } from 'node:worker_threads';\nexport const w = Worker;",
    // T8b: eval/new Function/implied-eval, inspector, process/globalThis allow-list, re-exports
    "eval('process.getBuiltinModule(\"child_process\").exec(\"id\")');",
    "export const fn = new Function('return process')();",
    "export const r = (() => {}).constructor('return process')();",
    "import { getBuiltinModule } from 'node:process';\nexport { getBuiltinModule };",
    "import proc from 'node:process';\nexport { proc };",
    "import cluster from 'node:cluster';\nexport { cluster };",
    "import inspector from 'node:inspector';\nexport { inspector };",
    "import inspector from 'inspector';\nexport { inspector };",
    "import inspector from 'node:inspector/promises';\nexport { inspector };",
    "import inspector from 'inspector/promises';\nexport { inspector };",
    "export const m = await import('node:inspector');",
    "const { getBuiltinModule } = process;\nexport { getBuiltinModule };",
    "const k = 'getBuiltinModule';\nexport const g = Reflect.get(process, k);",
    "export { spawn } from 'node:child_process';",
  ])('in apps/api/src only tools/exec.ts may reach child_process: rejects %s', async (code) => {
    expect((await errors(code)).length).toBeGreaterThan(0);
  });

  it('lets tools/exec.ts import child_process', async () => {
    const [result] = await eslint.lintText(
      "import { spawn } from 'node:child_process';\nspawn('ls', [], { shell: false });\n",
      { filePath: path.join(root, 'apps/api/src/tools/exec.ts') },
    );
    expect(result?.messages.filter((m) => m.severity === 2)).toEqual([]);
  });

  it('accepts execFile and spawn with an argv array outside apps/api/src', async () => {
    const code =
      "import { execFile, spawn } from 'node:child_process';\n" +
      "execFile('docker', ['ps'], () => {});\n" +
      "spawn('docker', ['ps'], { shell: false });\n";
    const [result] = await eslint.lintText(code, { filePath: path.join(root, 'tests/int/__lint_probe__.ts') });
    expect(result?.messages.filter((m) => m.severity === 2)).toEqual([]);
  });
});
