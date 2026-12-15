import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

// AGENTS.md invariant: host processes start only from an argv array, never through a shell (PRD AC35).
const CHILD_PROCESS = /^(node:)?child_process$/;
const SHELL_BAN_MESSAGE = 'Run host processes with execFile or spawn and an argv array; a shell is banned (AGENTS.md).';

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
      'no-restricted-syntax': [
        'error',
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
      ],
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.data/**', '**/coverage/**', 'docs/**', 'sources/**'],
  },
);
