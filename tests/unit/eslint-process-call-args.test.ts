import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { ESLint } from 'eslint';

const root = path.resolve(import.meta.dirname, '../..');
const eslint = new ESLint({ cwd: root });
const execFilePath = path.join(root, 'apps/api/src/tools/exec.ts');
const apiProbePath = path.join(root, 'apps/api/src/__lint_probe__.ts');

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
  ])('rejects %s in exec.ts', async (_name, code) => {
    expect(await errorRuleIds(code, execFilePath)).toContain(RULE_ID);
  });

  it('also rejects violating calls in any other file under apps/api/src', async () => {
    const code = "declare function spawn(cmd: string, args: string[], opts: object): void;\nconst opts = {};\nspawn('ls', [], opts);\n";
    expect(await errorRuleIds(code, apiProbePath)).toContain(RULE_ID);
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
  ])('accepts valid fixture: %s', async (_name, code) => {
    expect(await errorRuleIds(code, execFilePath)).toEqual([]);
  });
});
