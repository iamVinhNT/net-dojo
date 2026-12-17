import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

// AGENTS.md invariant: host processes start only from an argv array, never through a shell (PRD AC35).
const CHILD_PROCESS = /^(node:)?child_process$/;
const CHILD_PROCESS_ANY = /^(node:)?child_process(\/promises)?$/;
const SHELL_BAN_MESSAGE = 'Run host processes with execFile or spawn and an argv array; a shell is banned (AGENTS.md).';
const PROCESS_CALL_NAMES = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']);
const PROCESS_ALLOWED_PROPS = '/^(env|argv|exit|cwd|getuid|kill|on|pid|platform|arch)$/';
const GLOBALTHIS_ALLOWED_PROPS = '/^fetch$/';

function isUndefinedNode(node) {
  return (
    (node.type === 'Identifier' && node.name === 'undefined') ||
    (node.type === 'UnaryExpression' && node.operator === 'void')
  );
}

function checkOptionsObject(context, optionsNode) {
  for (const prop of optionsNode.properties) {
    if (prop.type === 'SpreadElement') {
      context.report({ node: prop, messageId: 'spreadInOptions' });
    } else if (prop.type === 'Property' && prop.computed) {
      context.report({ node: prop, messageId: 'computedOptionKey' });
    }
  }
}

function checkProcessCallArguments(context, callNode, callName) {
  const spreadArg = callNode.arguments.find((arg) => arg.type === 'SpreadElement');
  if (spreadArg) {
    context.report({ node: spreadArg, messageId: 'spreadInArgs' });
    return;
  }

  let args = callNode.arguments;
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
      checkOptionsObject(context, second);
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
    checkOptionsObject(context, options);
  } else if (!isUndefinedNode(options)) {
    context.report({ node: options, messageId: 'optionsNotLiteral' });
  }
}

const processCallArgsPlugin = {
  rules: {
    'process-call-args': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Require direct calls with an object literal options argument and forbid spreads/computed keys on child_process calls.',
        },
        schema: [],
        messages: {
          indirectProcessCall:
            'Call child_process spawning functions directly (no aliasing, .call/.apply, Reflect.apply, or wrapper expressions).',
          optionsNotLiteral:
            'Process call options must be an object literal (without variable indirection) so the shell ban can inspect it.',
          spreadInArgs: 'Spread elements are forbidden in the arguments list of a process call.',
          spreadInArgv: 'Spread elements are forbidden in the argv array of a process call.',
          spreadInOptions: 'Spread elements are forbidden in the options object literal of a process call.',
          computedOptionKey: 'Computed property keys are forbidden in the options object literal of a process call.',
        },
      },
      create(context) {
        return {
          ImportDeclaration(node) {
            if (node.importKind === 'type') return;
            if (typeof node.source.value !== 'string' || !CHILD_PROCESS_ANY.test(node.source.value)) {
              return;
            }

            for (const variable of context.sourceCode.getDeclaredVariables(node)) {
              const importDefs = variable.defs.filter((def) => def.type === 'ImportBinding');
              if (importDefs.length === 0) continue;

              // Skip type-only specifiers such as `import { type ChildProcess }`.
              const valueSpec = importDefs.find((def) => {
                const spec = def.node;
                return spec.type !== 'ImportSpecifier' || spec.importKind !== 'type';
              });
              if (!valueSpec) continue;

              const spec = valueSpec.node;
              const importedName =
                spec.type === 'ImportSpecifier'
                  ? spec.imported.type === 'Identifier'
                    ? spec.imported.name
                    : spec.imported.value
                  : null;

              for (const ref of variable.references) {
                if (ref.isValueReference === false) continue;
                const id = ref.identifier;
                const parent = id.parent;
                if (!parent || parent.type !== 'CallExpression' || parent.callee !== id) {
                  context.report({ node: id, messageId: 'indirectProcessCall' });
                  continue;
                }
                if (importedName && PROCESS_CALL_NAMES.has(importedName)) {
                  checkProcessCallArguments(context, parent, importedName);
                }
              }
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
    // `shell: x` and `'shell': x` (plus `['shell']: x` when literal); computed keys, spreads, and variable options in apps/api/src are banned by net-dojo/process-call-args.
    selector: "Property:matches([key.name='shell'], [key.value='shell']):not([value.value=false])",
    message: SHELL_BAN_MESSAGE,
  },
];

const EXECUTION_SHELL_IMPORT_BANS = ['child_process', 'node:child_process'].map((name) => ({
  name,
  importNames: ['exec', 'execSync'],
  message: SHELL_BAN_MESSAGE,
}));

const BYPASS_MODULE_IMPORT_BANS = [
  'module',
  'node:module',
  'worker_threads',
  'node:worker_threads',
  'vm',
  'node:vm',
  'inspector',
  'node:inspector',
  'inspector/promises',
  'node:inspector/promises',
].map((name) => ({
  name,
  message: 'This module could load child_process past the exec.ts boundary.',
}));

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-imports': ['error', ...EXECUTION_SHELL_IMPORT_BANS],
      'no-restricted-syntax': ['error', ...SHELL_BAN_SYNTAX],
    },
  },
  {
    // API-wide boundary (including tools/exec.ts): ban module/vm/worker_threads, backdoor member access,
    // non-literal dynamic import(), and enforce net-dojo/process-call-args on child_process calls (AC26).
    files: ['apps/api/src/**/*.ts'],
    plugins: {
      'net-dojo': processCallArgsPlugin,
    },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-imports': ['error', ...EXECUTION_SHELL_IMPORT_BANS, ...BYPASS_MODULE_IMPORT_BANS],
      'no-restricted-syntax': [
        'error',
        ...SHELL_BAN_SYNTAX,
        {
          selector: `Identifier[name='process']:not(MemberExpression[computed=false][property.type='Identifier'][property.name=${PROCESS_ALLOWED_PROPS}] > Identifier.object):not(MemberExpression[computed=false] > Identifier.property):not(ImportDeclaration[source.value=/^(node:)?process$/] > ImportDefaultSpecifier > Identifier.local):not(Property[computed=false][shorthand=false] > Identifier.key):not(TSPropertySignature[computed=false] > Identifier.key)`,
          message:
            'Only allow-listed non-computed properties on process are permitted in apps/api/src (child_process boundary).',
        },
        {
          selector: `Identifier[name='globalThis']:not(MemberExpression[computed=false][property.type='Identifier'][property.name=${GLOBALTHIS_ALLOWED_PROPS}] > Identifier.object):not(MemberExpression[computed=false] > Identifier.property):not(Property[computed=false][shorthand=false] > Identifier.key):not(TSPropertySignature[computed=false] > Identifier.key)`,
          message:
            'Only allow-listed non-computed properties on globalThis are permitted in apps/api/src (child_process boundary).',
        },
        {
          selector:
            "Identifier[name='global']:not(MemberExpression[computed=false] > Identifier.property):not(Property[computed=false][shorthand=false] > Identifier.key):not(TSPropertySignature[computed=false] > Identifier.key)",
          message: 'Direct access to global is forbidden in apps/api/src (child_process boundary).',
        },
        {
          selector:
            "ImportDeclaration[source.value=/^(node:)?process$/] > :matches(ImportSpecifier, ImportNamespaceSpecifier, ImportDefaultSpecifier[local.name!='process'])",
          message: "Import only default `process` from 'node:process' in apps/api/src (child_process boundary).",
        },
        {
          selector:
            ':matches(ExportNamedDeclaration, ExportAllDeclaration)[source.value=/^(node:)?(child_process(\\/promises)?|module|worker_threads|vm|inspector(\\/promises)?)$/]',
          message: 'Re-exporting child_process or bypass modules is forbidden in apps/api/src.',
        },
        {
          selector: 'ImportExpression[source.type!="Literal"]',
          message: 'Dynamic import() needs a literal specifier in apps/api/src (child_process boundary).',
        },
        {
          selector:
            'ImportExpression[source.value=/child_process|^(node:)?(module|worker_threads|vm|inspector(\\/promises)?)$/]',
          message: 'Start processes through apps/api/src/tools/exec.ts.',
        },
      ],
      'net-dojo/process-call-args': 'error',
    },
  },
  {
    // Outside tools/exec.ts, child_process itself is also banned.
    files: ['apps/api/src/**/*.ts'],
    ignores: ['apps/api/src/tools/exec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        ...['child_process', 'node:child_process', 'child_process/promises', 'node:child_process/promises'].map((name) => ({
          name,
          message: 'Start processes through apps/api/src/tools/exec.ts (run, runStream).',
        })),
        ...BYPASS_MODULE_IMPORT_BANS,
      ],
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.data/**', '**/coverage/**', 'docs/**', 'sources/**'],
  },
);
