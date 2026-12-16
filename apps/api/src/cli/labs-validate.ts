import path from 'node:path';
import process from 'node:process';
import { defaultLabsDir, validateLabs } from '../labs/loader/index.js';

function resolveTargetDir(args: string[]): string {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--dir' && args[i + 1]) {
      return path.resolve(args[i + 1]!);
    }
    if (arg.startsWith('--dir=')) {
      return path.resolve(arg.slice('--dir='.length));
    }
  }
  const positional = args.find((a) => !a.startsWith('-'));
  return positional ? path.resolve(positional) : defaultLabsDir();
}

export function runLabsValidate(args: string[] = process.argv.slice(2)): number {
  const targetDir = resolveTargetDir(args);
  const result = validateLabs(targetDir);

  if (result.problems.length > 0) {
    console.error(`Lab validation failed with ${result.problems.length} problem(s):`);
    for (const prob of result.problems) {
      const fieldDesc = prob.field ? ` [${prob.field}]` : '';
      console.error(`  - ${prob.file}${fieldDesc}: ${prob.message}`);
    }
    return 1;
  }

  const incidents = result.mocks.reduce((n, m) => n + m.labs.length, 0);
  console.log(`Labs valid: ${result.labs.length} lab(s), ${result.mocks.length} mock(s) with ${incidents} incident(s) at ${targetDir}`);
  return 0;
}

const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith('labs-validate.ts') || process.argv[1].endsWith('labs-validate.js'));

if (isMainModule) {
  process.exit(runLabsValidate());
}
