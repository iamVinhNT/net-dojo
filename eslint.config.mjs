import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

// AGENTS.md invariant: host processes start only from an argv array, never through a shell (PRD AC35).
const CHILD_PROCESS = /^(node:)?child_process$/;
const SHELL_BAN_MESSAGE = 'Run host processes with execFile or spawn and an argv array; a shell is banned (AGENTS.md).';

// Flat config replaces a rule's options per block, so the API block repeats these.
const SHELL_BAN_SYNTAX = [
  {
    selector: `ImportDeclaration[source.value=${CHILD_PROCESS}] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier)`,
    message: 'Import named functions from child_process so the shell ban can see them.',
  },
  {
    selector: `ImportExpression[source.value=${CHILD_PROCESS}]`,
    message: 'Import child_process statically so the shell ban can see it.',
  },
  {
    // `shell: x`, `'shell': x` and `['shell']: x`; a spread or a variable options object is not seen (review only).
    selector: "Property:matches([key.name='shell'], [key.value='shell']):not([value.value=false])",
    message: SHELL_BAN_MESSAGE,
  },
];

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-imports': [
        'error',
        ...['child_process', 'node:child_process'].map((name) => ({
          name,
          importNames: ['exec', 'execSync'],
          message: SHELL_BAN_MESSAGE,
        })),
      ],
      'no-restricted-syntax': ['error', ...SHELL_BAN_SYNTAX],
    },
  },
  {
    // In the API, only tools/exec.ts may start processes: every other module goes through it, so the
    // argv-only rule, the env allow-list and the timeouts apply to every process (AGENTS.md).
    files: ['apps/api/src/**/*.ts'],
    ignores: ['apps/api/src/tools/exec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        ...['child_process', 'node:child_process', 'child_process/promises', 'node:child_process/promises'].map((name) => ({
          name,
          message: 'Start processes through apps/api/src/tools/exec.ts (run, runStream).',
        })),
        ...['module', 'node:module', 'worker_threads', 'node:worker_threads', 'vm', 'node:vm'].map((name) => ({
          name,
          message: 'This module could load child_process past the exec.ts boundary.',
        })),
      ],
      'no-restricted-syntax': [
        'error',
        ...SHELL_BAN_SYNTAX,
        {
          selector: 'MemberExpression[property.name=/^(getBuiltinModule|binding|_linkedBinding|dlopen)$/]',
          message: 'Start processes through apps/api/src/tools/exec.ts.',
        },
        {
          selector: 'ImportExpression[source.type!="Literal"]',
          message: 'Dynamic import() needs a literal specifier in apps/api/src (child_process boundary).',
        },
        {
          selector: 'ImportExpression[source.value=/child_process|^(node:)?(module|worker_threads|vm)$/]',
          message: 'Start processes through apps/api/src/tools/exec.ts.',
        },
      ],
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.data/**', '**/coverage/**', 'docs/**', 'sources/**'],
  },
);
