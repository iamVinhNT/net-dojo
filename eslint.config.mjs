import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

// AGENTS.md invariant: host processes start only from an argv array, never through a shell (PRD AC35).
const CHILD_PROCESS = /^(node:)?child_process$/;
const SHELL_BAN_MESSAGE = 'Run host processes with execFile or spawn and an argv array; a shell is banned (AGENTS.md).';
const PROCESS_CALL_NAMES = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']);

function isUndefinedNode(node) {
  return (
    (node.type === 'Identifier' && node.name === 'undefined') ||
    (node.type === 'UnaryExpression' && node.operator === 'void')
  );
}

function getProcessCallName(callee) {
  if (callee.type === 'Identifier' && PROCESS_CALL_NAMES.has(callee.name)) {
    return callee.name;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    PROCESS_CALL_NAMES.has(callee.property.name)
  ) {
    return callee.property.name;
  }
  return null;
}

const processCallArgsPlugin = {
  rules: {
    'process-call-args': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Require an object literal options argument and forbid spread in argv/options on spawn/execFile/fork calls.',
        },
        schema: [],
        messages: {
          optionsNotLiteral:
            'Process call options must be an object literal (without variable indirection) so the shell ban can inspect it.',
          spreadInArgv: 'Spread elements are forbidden in the argv array of a process call.',
          spreadInOptions: 'Spread elements are forbidden in the options object literal of a process call.',
        },
      },
      create(context) {
        return {
          CallExpression(node) {
            const callName = getProcessCallName(node.callee);
            if (!callName) return;

            let args = node.arguments;
            if (
              (callName === 'execFile' || callName === 'execFileSync') &&
              args.length >= 2 &&
              (args[args.length - 1].type === 'ArrowFunctionExpression' ||
                args[args.length - 1].type === 'FunctionExpression')
            ) {
              args = args.slice(0, -1);
            }

            if (args.length <= 1) return;

            if (args.length === 2) {
              const second = args[1];
              if (second.type === 'ArrayExpression') {
                if (second.elements.some((el) => el?.type === 'SpreadElement')) {
                  context.report({ node: second, messageId: 'spreadInArgv' });
                }
              } else if (second.type === 'ObjectExpression') {
                if (second.properties.some((prop) => prop.type === 'SpreadElement')) {
                  context.report({ node: second, messageId: 'spreadInOptions' });
                }
              } else if (!isUndefinedNode(second)) {
                context.report({ node: second, messageId: 'optionsNotLiteral' });
              }
              return;
            }

            const argv = args[1];
            const options = args[2];

            if (argv.type === 'ArrayExpression' && argv.elements.some((el) => el?.type === 'SpreadElement')) {
              context.report({ node: argv, messageId: 'spreadInArgv' });
            }

            if (options.type === 'ObjectExpression') {
              if (options.properties.some((prop) => prop.type === 'SpreadElement')) {
                context.report({ node: options, messageId: 'spreadInOptions' });
              }
            } else if (!isUndefinedNode(options)) {
              context.report({ node: options, messageId: 'optionsNotLiteral' });
            }
          },
        };
      },
    },
  },
};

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
    // `shell: x`, `'shell': x` and `['shell']: x`; spread and variable options in apps/api/src are banned by net-dojo/process-call-args.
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
    // Anywhere in apps/api/src (including tools/exec.ts), spawn/execFile/fork must use a literal options object
    // and never spread into argv or options (AC26).
    files: ['apps/api/src/**/*.ts'],
    plugins: {
      'net-dojo': processCallArgsPlugin,
    },
    rules: {
      'net-dojo/process-call-args': 'error',
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.data/**', '**/coverage/**', 'docs/**', 'sources/**'],
  },
);
