import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { ESLint } from 'eslint';

const root = path.resolve(import.meta.dirname, '../..');
const eslint = new ESLint({ cwd: root });
const execFilePath = path.join(root, 'apps/api/src/tools/exec.ts');
const labsProbePath = path.join(root, 'apps/api/src/labs/probe.ts');

const RULE_ID = 'net-dojo/process-call-args';

async function errorRuleIds(code: string, filePath = execFilePath): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.ruleId ?? 'fatal');
}

describe('ESLint process-call-args rule (AC26)', () => {
  it.each([
    [
      'spawn with variable options (3 args)',
      "import { spawn } from 'node:child_process';\nconst opts = {};\nspawn('ls', [], opts);\n",
    ],
    [
      'spawn with variable options (2 args)',
      "import { spawn } from 'node:child_process';\nconst opts = {};\nspawn('ls', opts);\n",
    ],
    [
      'spawn with call-expression options',
      "import { spawn } from 'node:child_process';\nconst getOpts = () => ({});\nspawn('ls', [], getOpts());\n",
    ],
    [
      'execFile with variable options and callback',
      "import { execFile } from 'node:child_process';\nconst opts = {};\nexecFile('ls', [], opts, () => {});\n",
    ],
    [
      'execFile with 2-arg variable options and callback',
      "import { execFile } from 'node:child_process';\nconst opts = {};\nexecFile('ls', opts, () => {});\n",
    ],
    [
      'fork with variable options',
      "import { fork } from 'node:child_process';\nconst opts = {};\nfork('./w.js', [], opts);\n",
    ],
    [
      'spawn with spread in argv (3 args)',
      "import { spawn } from 'node:child_process';\nconst a = ['-la'];\nspawn('ls', [...a], { shell: false });\n",
    ],
    [
      'spawn with spread in argv (2 args)',
      "import { spawn } from 'node:child_process';\nconst a = ['-la'];\nspawn('ls', [...a]);\n",
    ],
    [
      'execFile with spread in argv and callback',
      "import { execFile } from 'node:child_process';\nconst a = ['-la'];\nexecFile('ls', [...a], () => {});\n",
    ],
    [
      'spawn with spread in options (3 args)',
      "import { spawn } from 'node:child_process';\nconst o = {};\nspawn('ls', [], { ...o });\n",
    ],
    [
      'spawn with spread in options (2 args)',
      "import { spawn } from 'node:child_process';\nconst o = {};\nspawn('ls', { ...o });\n",
    ],
    [
      'execFile with spread in options and callback',
      "import { execFile } from 'node:child_process';\nconst o = {};\nexecFile('ls', [], { ...o }, () => {});\n",
    ],
    [
      'fork with spread in options',
      "import { fork } from 'node:child_process';\nconst o = {};\nfork('./w.js', [], { ...o });\n",
    ],
    // B1: aliased imports, variable aliases, .call/.apply, Reflect.apply, wrapper expressions
    [
      'B1: aliased spawn with variable options',
      "import { spawn as s } from 'node:child_process';\nconst o = {};\ns('ls', [], o);\n",
    ],
    [
      'B1: aliased execFileSync with variable options',
      "import { execFileSync as efs } from 'node:child_process';\nconst o = {};\nefs('ls', [], o);\n",
    ],
    [
      'B1: local alias const s = spawn',
      "import { spawn } from 'node:child_process';\nconst s = spawn;\ns('ls', [], { shell: false });\n",
    ],
    [
      'B1: spawn.call',
      "import { spawn } from 'node:child_process';\nspawn.call(null, 'ls', [], { shell: false });\n",
    ],
    [
      'B1: spawn.apply',
      "import { spawn } from 'node:child_process';\nspawn.apply(null, ['ls', [], { shell: false }]);\n",
    ],
    [
      'B1: Reflect.apply(spawn, ...)',
      "import { spawn } from 'node:child_process';\nReflect.apply(spawn, null, ['ls', [], { shell: false }]);\n",
    ],
    [
      'B1: (0, spawn)(...)',
      "import { spawn } from 'node:child_process';\n(0, spawn)('ls', [], { shell: false });\n",
    ],
    [
      'B1: spawn!(...)',
      "import { spawn } from 'node:child_process';\nspawn!('ls', [], { shell: false });\n",
    ],
    [
      'B1: (spawn as typeof spawn)(...)',
      "import { spawn } from 'node:child_process';\n(spawn as typeof spawn)('ls', [], { shell: false });\n",
    ],
    // B2: spread directly in arguments list
    [
      'B2: spawn(...a)',
      "import { spawn } from 'node:child_process';\nconst a = ['ls', [], { shell: true }] as const;\nspawn(...a);\n",
    ],
    [
      'B2: execFile(...a)',
      "import { execFile } from 'node:child_process';\nconst a = ['ls'] as const;\nexecFile(...a);\n",
    ],
    // B3: computed keys in options object literal
    [
      'B3: computed template literal key in options',
      "import { spawnSync } from 'node:child_process';\nspawnSync('ls', [], { [`shell`]: true });\n",
    ],
    [
      'B3: computed variable key in options',
      "import { spawnSync } from 'node:child_process';\nconst k = 'shell';\nspawnSync('ls', [], { [k]: true });\n",
    ],
    [
      'B3: computed binary expression key in options',
      "import { spawnSync } from 'node:child_process';\nspawnSync('ls', [], { ['sh' + 'ell']: true });\n",
    ],
    [
      'B3: computed key in 2-arg options',
      "import { spawn } from 'node:child_process';\nspawn('ls', { [`shell`]: true });\n",
    ],
  ])('rejects %s in exec.ts', async (_name, code) => {
    expect(await errorRuleIds(code, execFilePath)).toContain(RULE_ID);
  });

  it.each([
    [
      'B4: process["getBuiltinModule"]',
      "export const cp = process['getBuiltinModule']('node:child_process');\n",
    ],
    [
      'B4: process[`binding`]',
      "export const b = process[`binding`]('spawn_sync');\n",
    ],
    [
      'B4: (process as unknown)[k]',
      "const k = 'getBuiltinModule';\nexport const cp = (process as Record<string, (n: string) => unknown>)[k]('node:child_process');\n",
    ],
    [
      'B4: aliased p["getBuiltinModule"]',
      "const p = process;\nexport const cp = p['getBuiltinModule']('node:child_process');\n",
    ],
    [
      'B4: aliased p[`binding`]',
      "const p = process;\nexport const b = p[`binding`]('spawn_sync');\n",
    ],
  ])('rejects %s in apps/api/src/labs/probe.ts', async (_name, code) => {
    expect(await errorRuleIds(code, labsProbePath)).toContain('no-restricted-syntax');
  });

  it.each([
    [
      'B5: node:module import in exec.ts',
      "import { createRequire } from 'node:module';\nexport const r = createRequire(import.meta.url);\n",
      'no-restricted-imports',
    ],
    [
      'B5: process.getBuiltinModule in exec.ts',
      "export const cp = process.getBuiltinModule('node:child_process');\n",
      'no-restricted-syntax',
    ],
    [
      'B5: non-literal dynamic import in exec.ts',
      "const n = 'node:child_process';\nexport const m = await import(n);\n",
      'no-restricted-syntax',
    ],
    [
      'B5: process["getBuiltinModule"] in exec.ts',
      "export const cp = process['getBuiltinModule']('node:child_process');\n",
      'no-restricted-syntax',
    ],
  ])('rejects %s', async (_name, code, expectedRule) => {
    expect(await errorRuleIds(code, execFilePath)).toContain(expectedRule);
  });

  it('does not flag unrelated .spawn() methods in apps/api/src', async () => {
    const code = "const runner = { spawn: (_c: string, _a: string[], o: object) => o };\nconst opts = {};\nrunner.spawn('ls', [], opts);\n";
    expect(await errorRuleIds(code, labsProbePath)).toEqual([]);
  });

  it.each([
    [
      'spawn with literal options and argv array',
      "import { spawn } from 'node:child_process';\nspawn('ls', ['-la'], { shell: false, detached: true });\n",
    ],
    [
      'spawn with args identifier and literal options',
      "import { spawn } from 'node:child_process';\nconst args = ['-la'];\nspawn('ls', args, { shell: false });\n",
    ],
    [
      'spawn with argv array only',
      "import { spawn } from 'node:child_process';\nspawn('ls', ['-la']);\n",
    ],
    [
      'spawn with literal options only',
      "import { spawn } from 'node:child_process';\nspawn('ls', { shell: false });\n",
    ],
    [
      'spawn with command only',
      "import { spawn } from 'node:child_process';\nspawn('ls');\n",
    ],
    [
      'execFile with argv array, literal options, and callback',
      "import { execFile } from 'node:child_process';\nexecFile('ls', ['-la'], { shell: false }, () => {});\n",
    ],
    [
      'execFile with argv array and callback',
      "import { execFile } from 'node:child_process';\nexecFile('ls', ['-la'], () => {});\n",
    ],
    [
      'execFile with literal options and callback',
      "import { execFile } from 'node:child_process';\nexecFile('ls', { shell: false }, () => {});\n",
    ],
    [
      'fork with argv array and literal options',
      "import { fork } from 'node:child_process';\nfork('./w.js', ['a'], { detached: true });\n",
    ],
    [
      'type-only ChildProcess import alongside spawn',
      "import { spawn, type ChildProcess } from 'node:child_process';\nexport type CP = ChildProcess;\nspawn('ls', [], { shell: false });\n",
    ],
  ])('accepts valid fixture: %s', async (_name, code) => {
    expect(await errorRuleIds(code, execFilePath)).toEqual([]);
  });
});
