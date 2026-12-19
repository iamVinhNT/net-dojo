import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearLabCache,
  getLoadedLabs,
  MAX_LAB_FILE_BYTES,
  reloadLabs,
  validateLabs,
} from '../src/labs/loader/index.js';
import { runLabsValidate } from '../src/cli/labs-validate.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, 'fixtures/labs');
const FIXTURE_LAB_DIR = path.join(FIXTURES_DIR, 'm01/fixture-gateway');

const tempDirs: string[] = [];

function makeTempLabsTree(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-labs-test-'));
  tempDirs.push(dir);
  return dir;
}

function copyFixtureLab(targetRoot: string, moduleDir = 'm01', labDirName = 'fixture-gateway'): string {
  const dest = path.join(targetRoot, moduleDir, labDirName);
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(FIXTURE_LAB_DIR, dest, { recursive: true });
  return dest;
}

afterEach(() => {
  clearLabCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('labs loader & validator', () => {
  it('loads the valid fixture tree with repo-relative paths and zero problems', () => {
    const res = validateLabs(FIXTURES_DIR);
    expect(res.problems).toEqual([]);
    expect(res.labs).toHaveLength(2);
    const gateway = res.labs.find((l) => l.id === 'fixture-gateway');
    const netns = res.labs.find((l) => l.id === 'fixture-netns');
    expect(gateway?.lesson).toContain('gateway');
    expect(gateway?.solution.steps).toHaveLength(1);
    expect(netns?.topology?.nodes).toEqual(['host', 'red']);
  });

  it('treats a missing or empty labs directory as valid (0 labs)', () => {
    const missing = path.join(makeTempLabsTree(), 'does-not-exist');
    expect(validateLabs(missing)).toEqual({ labs: [], mocks: [], problems: [] });

    const empty = makeTempLabsTree();
    expect(validateLabs(empty)).toEqual({ labs: [], mocks: [], problems: [] });
  });

  it('caches loaded labs and reloads on demand', () => {
    const root = makeTempLabsTree();
    copyFixtureLab(root);

    const first = getLoadedLabs(root);
    expect(first).toHaveLength(1);
    expect(getLoadedLabs(root)).toBe(first);

    const reloaded = reloadLabs(root);
    expect(reloaded).toHaveLength(1);
    expect(reloaded).not.toBe(first);
  });

  it('reports bad YAML syntax and unknown tags with file name', () => {
    const root = makeTempLabsTree();
    const labDir = copyFixtureLab(root);
    fs.writeFileSync(path.join(labDir, 'lab.yaml'), 'id: [unclosed\n');

    const res = validateLabs(root);
    expect(res.problems.length).toBeGreaterThan(0);
    expect(res.problems[0]?.file).toContain('lab.yaml');
    expect(res.problems[0]?.message).toMatch(/YAML syntax error/i);

    const rootTag = makeTempLabsTree();
    const labDirTag = copyFixtureLab(rootTag);
    const original = fs.readFileSync(path.join(labDirTag, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDirTag, 'lab.yaml'), original.replace('id: fixture-gateway', 'id: !custom fixture-gateway'));

    const resTag = validateLabs(rootTag);
    expect(resTag.problems.some((p) => p.file.endsWith('lab.yaml') && p.message.includes('explicit tag'))).toBe(true);
  });

  it('rejects duplicate YAML keys', () => {
    const root = makeTempLabsTree();
    const labDir = copyFixtureLab(root);
    const original = fs.readFileSync(path.join(labDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir, 'lab.yaml'), `${original}\nminutes: 5\n`);

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && /unique|duplicate/i.test(p.message))).toBe(true);
  });

  it('reports schema errors with file name and field path', () => {
    const root = makeTempLabsTree();
    const labDir = copyFixtureLab(root);
    const original = fs.readFileSync(path.join(labDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir, 'lab.yaml'), original.replace('minutes: 10', 'minutes: -1'));

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === 'minutes')).toBe(true);
  });

  it('rejects unknown check type', () => {
    const root = makeTempLabsTree();
    const labDir = copyFixtureLab(root);
    const original = fs.readFileSync(path.join(labDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir, 'lab.yaml'), original.replace('type: reachable', 'type: magic-probe'));

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && p.field?.startsWith('checks.0'))).toBe(true);
  });

  it('rejects check on an unknown node', () => {
    const root = makeTempLabsTree();
    const labDir = copyFixtureLab(root);
    const original = fs.readFileSync(path.join(labDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir, 'lab.yaml'), original.replace('from: client\n    to: "10.10.2.2"\n    proto: icmp', 'from: ghost\n    to: "10.10.2.2"\n    proto: icmp'));

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === 'checks.0' && p.message.includes('ghost'))).toBe(true);
  });

  it('rejects solution step on an unknown node', () => {
    const root = makeTempLabsTree();
    const labDir = copyFixtureLab(root);
    const original = fs.readFileSync(path.join(labDir, 'solution.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir, 'solution.yaml'), original.replace('node: router', 'node: ghost'));

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.file.endsWith('solution.yaml') && p.field === 'steps.0.node')).toBe(true);
  });

  it('rejects route-via.dev and Route.dev not on the node in topology', () => {
    const root1 = makeTempLabsTree();
    const labDir1 = copyFixtureLab(root1);
    const orig1 = fs.readFileSync(path.join(labDir1, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir1, 'lab.yaml'), orig1.replace('via: "10.10.1.1"\n    dev: eth0', 'via: "10.10.1.1"\n    dev: eth9'));

    const res1 = validateLabs(root1);
    expect(res1.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === 'checks.1.dev')).toBe(true);

    const root2 = makeTempLabsTree();
    const labDir2 = copyFixtureLab(root2);
    const orig2 = fs.readFileSync(path.join(labDir2, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir2, 'lab.yaml'), orig2.replace('via: "10.10.1.1"\n        dev: eth0', 'via: "10.10.1.1"\n        dev: eth9'));

    const res2 = validateLabs(root2);
    expect(res2.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === 'topology.routes.client.0.dev')).toBe(true);
  });

  it('rejects self prerequisite and missing prerequisite', () => {
    const rootSelf = makeTempLabsTree();
    const labSelf = copyFixtureLab(rootSelf);
    const origSelf = fs.readFileSync(path.join(labSelf, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labSelf, 'lab.yaml'), `${origSelf}prerequisites:\n  - fixture-gateway\n`);

    const resSelf = validateLabs(rootSelf);
    expect(resSelf.problems.some((p) => p.field === 'prerequisites' && p.message.includes('itself'))).toBe(true);

    const rootMissing = makeTempLabsTree();
    const labMissing = copyFixtureLab(rootMissing);
    const origMissing = fs.readFileSync(path.join(labMissing, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labMissing, 'lab.yaml'), `${origMissing}prerequisites:\n  - missing-lab\n`);

    const resMissing = validateLabs(rootMissing);
    expect(resMissing.problems.some((p) => p.field === 'prerequisites' && p.message.includes('missing-lab'))).toBe(true);
  });

  it('rejects duplicate lab id across the tree and duplicate order within a module', () => {
    const root = makeTempLabsTree();
    copyFixtureLab(root, 'm01', 'fixture-gateway');
    const secondDir = copyFixtureLab(root, 'm02', 'fixture-gateway');
    const origSecond = fs.readFileSync(path.join(secondDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(secondDir, 'lab.yaml'), origSecond.replace('module: 1', 'module: 2').replace('net.1.routing', 'net.2.routing'));

    const resDupId = validateLabs(root);
    expect(resDupId.problems.some((p) => p.field === 'id' && p.message.includes('Duplicate lab id'))).toBe(true);

    const rootOrder = makeTempLabsTree();
    copyFixtureLab(rootOrder, 'm01', 'fixture-gateway');
    const lab2Dir = copyFixtureLab(rootOrder, 'm01', 'fixture-second');
    const orig2 = fs.readFileSync(path.join(lab2Dir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(lab2Dir, 'lab.yaml'), orig2.replace('id: fixture-gateway', 'id: fixture-second'));

    const resDupOrder = validateLabs(rootOrder);
    expect(resDupOrder.problems.some((p) => p.field === 'order' && p.message.includes('Duplicate order'))).toBe(true);
  });

  it('rejects directory/id mismatch and module/directory mismatch', () => {
    const root = makeTempLabsTree();
    copyFixtureLab(root, 'm02', 'wrong-dir');

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === 'id')).toBe(true);
    expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === 'module')).toBe(true);
  });

  it('rejects missing or empty lesson.md', () => {
    const rootMissing = makeTempLabsTree();
    const labMissing = copyFixtureLab(rootMissing);
    fs.rmSync(path.join(labMissing, 'lesson.md'));

    const resMissing = validateLabs(rootMissing);
    expect(resMissing.problems.some((p) => p.file.endsWith('lesson.md'))).toBe(true);

    const rootEmpty = makeTempLabsTree();
    const labEmpty = copyFixtureLab(rootEmpty);
    fs.writeFileSync(path.join(labEmpty, 'lesson.md'), '   \n');

    const resEmpty = validateLabs(rootEmpty);
    expect(resEmpty.problems.some((p) => p.file.endsWith('lesson.md'))).toBe(true);
  });

  it('rejects a lab file that still declares learner.sysAdmin', () => {
    const root = makeTempLabsTree();
    const labDir = copyFixtureLab(root);
    const orig = fs.readFileSync(path.join(labDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(labDir, 'lab.yaml'), `${orig}\nlearner:\n  sysAdmin: true\n`);

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && p.message.includes('learner'))).toBe(true);
  });

  it('uses repo-relative paths for files inside the repository', () => {
    const repoTemp = fs.mkdtempSync(path.join(import.meta.dirname, '.tmp-labs-'));
    tempDirs.push(repoTemp);
    const labDir = copyFixtureLab(repoTemp);
    fs.rmSync(path.join(labDir, 'lesson.md'));

    const res = validateLabs(repoTemp);
    expect(res.problems).toHaveLength(1);
    const file = res.problems[0]?.file ?? '';
    expect(path.isAbsolute(file)).toBe(false);
    expect(file).toMatch(/^apps\/api\/test\/\.tmp-labs-[^/]+\/m01\/fixture-gateway\/lesson\.md$/);
  });

  it('does not report a false cycle through lab-c when lab-a -> lab-b -> lab-a and lab-c -> lab-a', () => {
    const root = makeTempLabsTree();
    const makeLab = (id: string, order: number, prereq: string) => {
      const dir = copyFixtureLab(root, 'm01', id);
      const orig = fs.readFileSync(path.join(dir, 'lab.yaml'), 'utf8');
      fs.writeFileSync(
        path.join(dir, 'lab.yaml'),
        `${orig.replace('id: fixture-gateway', `id: ${id}`).replace('order: 1', `order: ${order}`)}prerequisites:\n  - ${prereq}\n`,
      );
    };
    makeLab('lab-a', 1, 'lab-b');
    makeLab('lab-b', 2, 'lab-a');
    makeLab('lab-c', 3, 'lab-a');

    const res = validateLabs(root);
    const cycleProblems = res.problems.filter((p) => p.message.includes('Prerequisite cycle detected'));
    expect(cycleProblems).toHaveLength(1);
    expect(cycleProblems[0]?.message).toContain('lab-a -> lab-b -> lab-a');
    expect(cycleProblems[0]?.message).not.toContain('lab-c');
  });

  it('skips non-existent prerequisite error when prerequisite exists on disk but failed validation', () => {
    const root = makeTempLabsTree();
    const brokenDir = copyFixtureLab(root, 'm01', 'broken-prereq');
    const origBroken = fs.readFileSync(path.join(brokenDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(
      path.join(brokenDir, 'lab.yaml'),
      origBroken.replace('id: fixture-gateway', 'id: broken-prereq').replace('minutes: 10', 'minutes: -1'),
    );

    const validDir = copyFixtureLab(root, 'm01', 'valid-dependent');
    const origValid = fs.readFileSync(path.join(validDir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(
      path.join(validDir, 'lab.yaml'),
      `${origValid.replace('id: fixture-gateway', 'id: valid-dependent').replace('order: 1', 'order: 2')}prerequisites:\n  - broken-prereq\n`,
    );

    const res = validateLabs(root);
    expect(res.problems.some((p) => p.field === 'minutes')).toBe(true);
    expect(res.problems.some((p) => p.message.includes('non-existent prerequisite'))).toBe(false);
  });

  it('rejects lab.yaml, solution.yaml and lesson.md over 256 KiB', () => {
    for (const fileName of ['lab.yaml', 'solution.yaml', 'lesson.md'] as const) {
      const root = makeTempLabsTree();
      const labDir = copyFixtureLab(root);
      fs.writeFileSync(path.join(labDir, fileName), 'a'.repeat(MAX_LAB_FILE_BYTES + 1));

      const res = validateLabs(root);
      expect(res.problems.some((p) => p.file.endsWith(fileName) && /256 KiB/i.test(p.message))).toBe(true);
    }
  });

  it('rejects anchors/aliases, merge keys, explicit tags, __proto__ keys, and symlinked module dirs', () => {
    // Anchor and alias
    const rootAlias = makeTempLabsTree();
    const dirAlias = copyFixtureLab(rootAlias);
    const origAlias = fs.readFileSync(path.join(dirAlias, 'lab.yaml'), 'utf8');
    fs.writeFileSync(
      path.join(dirAlias, 'lab.yaml'),
      origAlias.replace('title: "Khắc phục sự cố gateway chuyển tiếp gói tin"', 'title: &t "Khắc phục"\n_ref: *t'),
    );
    const resAlias = validateLabs(rootAlias);
    expect(resAlias.problems.some((p) => p.file.endsWith('lab.yaml') && p.message.includes('anchor'))).toBe(true);
    expect(resAlias.problems.some((p) => p.file.endsWith('lab.yaml') && p.message.includes('alias'))).toBe(true);

    // Merge key (<<)
    const rootMerge = makeTempLabsTree();
    const dirMerge = copyFixtureLab(rootMerge);
    const origMerge = fs.readFileSync(path.join(dirMerge, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(dirMerge, 'lab.yaml'), `${origMerge}\n<<:\n  extra: 1\n`);
    const resMerge = validateLabs(rootMerge);
    expect(resMerge.problems.some((p) => p.file.endsWith('lab.yaml') && p.message.includes('merge key'))).toBe(true);

    // Explicit tag
    const rootTag = makeTempLabsTree();
    const dirTag = copyFixtureLab(rootTag);
    const origTag = fs.readFileSync(path.join(dirTag, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(dirTag, 'lab.yaml'), origTag.replace('minutes: 10', 'minutes: !!int 10'));
    const resTag = validateLabs(rootTag);
    expect(resTag.problems.some((p) => p.file.endsWith('lab.yaml') && p.message.includes('explicit tag'))).toBe(true);

    // __proto__ key
    const rootProto = makeTempLabsTree();
    const dirProto = copyFixtureLab(rootProto);
    const origProto = fs.readFileSync(path.join(dirProto, 'lab.yaml'), 'utf8');
    fs.writeFileSync(path.join(dirProto, 'lab.yaml'), `${origProto}\n__proto__:\n  polluted: true\n`);
    const resProto = validateLabs(rootProto);
    expect(resProto.problems.some((p) => p.file.endsWith('lab.yaml') && p.message.includes('__proto__'))).toBe(true);

    // Symlinked module directory
    const rootSymlink = makeTempLabsTree();
    const realTarget = makeTempLabsTree();
    copyFixtureLab(realTarget);
    fs.symlinkSync(path.join(realTarget, 'm01'), path.join(rootSymlink, 'm01'));
    const resSymlink = validateLabs(rootSymlink);
    expect(resSymlink.problems.some((p) => p.file.endsWith('m01') && p.message.includes('symbolic link'))).toBe(true);
  });

  it('CLI runLabsValidate exits 0 on valid/empty dir and 1 on broken dir', () => {
    expect(runLabsValidate(['--dir', FIXTURES_DIR])).toBe(0);

    const broken = makeTempLabsTree();
    const labDir = copyFixtureLab(broken);
    fs.rmSync(path.join(labDir, 'lesson.md'));
    expect(runLabsValidate(['--dir', broken])).toBe(1);
  });

  it('rejects relative argv[0] in setup steps and exec-output checks (AC13)', () => {
    const rootSetup = makeTempLabsTree();
    const dirSetup = copyFixtureLab(rootSetup);
    const origSetup = fs.readFileSync(path.join(dirSetup, 'lab.yaml'), 'utf8');
    fs.writeFileSync(
      path.join(dirSetup, 'lab.yaml'),
      origSetup.replace('/usr/sbin/sysctl', 'sysctl'),
    );
    const resSetup = validateLabs(rootSetup);
    expect(
      resSetup.problems.some(
        (p) =>
          p.file.endsWith('lab.yaml') &&
          p.field === 'setup.steps.0.argv.0' &&
          /absolute/i.test(p.message),
      ),
    ).toBe(true);

    const rootCheck = makeTempLabsTree();
    const dirCheck = copyFixtureLab(rootCheck);
    const origCheck = fs.readFileSync(path.join(dirCheck, 'lab.yaml'), 'utf8');
    fs.writeFileSync(
      path.join(dirCheck, 'lab.yaml'),
      `${origCheck.replace(
        'checks:',
        'checks:\n  - id: rel-exec\n    description: "relative binary"\n    type: exec-output\n    node: client\n    argv: [ip, addr]\n    contains: "lo"\n',
      )}`,
    );
    const resCheck = validateLabs(rootCheck);
    expect(
      resCheck.problems.some(
        (p) =>
          p.file.endsWith('lab.yaml') &&
          p.field === 'checks.0.argv.0' &&
          /absolute/i.test(p.message),
      ),
    ).toBe(true);
  });

  it('rejects relative argv[0] in solution steps', () => {
    const root = makeTempLabsTree();
    const dir = copyFixtureLab(root);
    const orig = fs.readFileSync(path.join(dir, 'solution.yaml'), 'utf8');
    fs.writeFileSync(path.join(dir, 'solution.yaml'), orig.replace('/usr/sbin/sysctl', 'sysctl'));
    const res = validateLabs(root);
    expect(
      res.problems.some((p) => p.file.endsWith('solution.yaml') && p.field === 'steps.0.argv.0' && /absolute/i.test(p.message)),
    ).toBe(true);
  });

  it('validates targets per env in setup, checks, and solution.yaml for dind and k8s', () => {
    const writeEnvLab = (
      root: string,
      opts: {
        moduleDir: string;
        id: string;
        env: 'dind' | 'k8s';
        setupNode: string;
        solutionNode: string;
        checkNode: string;
      },
    ) => {
      const dir = path.join(root, opts.moduleDir, opts.id);
      fs.mkdirSync(dir, { recursive: true });
      const modNum = Number(opts.moduleDir.slice(1));
      const nsBlock = opts.env === 'k8s' ? 'namespaces:\n  - lab-app\n' : '';
      const bin = opts.env === 'dind' ? '/usr/local/bin/docker' : '/usr/local/bin/kubectl';
      fs.writeFileSync(
        path.join(dir, 'lab.yaml'),
        `id: ${opts.id}
title: "Env lab"
module: ${modNum}
competencies:
  - net.${modNum}.test
kind: guided
level: 1
minutes: 5
env: ${opts.env}
${nsBlock}objectives:
  - "Test"
setup:
  steps:
    - node: ${opts.setupNode}
      argv:
        - ${bin}
        - version
checks:
  - id: chk-1
    description: "exec"
    type: exec-output
    node: ${opts.checkNode}
    argv:
      - ${bin}
      - version
    contains: "v"
hints:
  - "h1"
  - "h2"
  - "h3"
`,
      );
      fs.writeFileSync(path.join(dir, 'lesson.md'), '# Lesson\n');
      fs.writeFileSync(
        path.join(dir, 'solution.yaml'),
        `steps:
  - node: ${opts.solutionNode}
    argv:
      - ${bin}
      - version
explanation: "Done."
`,
      );
    };

    const validRoot = makeTempLabsTree();
    writeEnvLab(validRoot, {
      moduleDir: 'm11',
      id: 'dind-ok',
      env: 'dind',
      setupNode: 'dind',
      solutionNode: 'dind',
      checkNode: 'dind',
    });
    writeEnvLab(validRoot, {
      moduleDir: 'm12',
      id: 'k8s-ok',
      env: 'k8s',
      setupNode: 'workstation',
      solutionNode: 'workstation',
      checkNode: 'workstation',
    });
    expect(validateLabs(validRoot).problems).toEqual([]);

    const badSolutionRoot = makeTempLabsTree();
    writeEnvLab(badSolutionRoot, {
      moduleDir: 'm11',
      id: 'dind-bad-sol',
      env: 'dind',
      setupNode: 'dind',
      solutionNode: 'workstation',
      checkNode: 'dind',
    });
    writeEnvLab(badSolutionRoot, {
      moduleDir: 'm12',
      id: 'k8s-bad-sol',
      env: 'k8s',
      setupNode: 'workstation',
      solutionNode: 'dind',
      checkNode: 'workstation',
    });
    const badSolRes = validateLabs(badSolutionRoot);
    expect(
      badSolRes.problems.some(
        (p) => p.file.includes('dind-bad-sol/solution.yaml') && p.field === 'steps.0.node' && p.message.includes('workstation'),
      ),
    ).toBe(true);
    expect(
      badSolRes.problems.some(
        (p) => p.file.includes('k8s-bad-sol/solution.yaml') && p.field === 'steps.0.node' && p.message.includes('dind'),
      ),
    ).toBe(true);
  });

  it('rejects resource checks in sandbox labs', () => {
    const root = makeTempLabsTree();
    const dir = copyFixtureLab(root);
    const orig = fs.readFileSync(path.join(dir, 'lab.yaml'), 'utf8');
    fs.writeFileSync(
      path.join(dir, 'lab.yaml'),
      orig.replace(
        'checks:',
        `checks:\n  - id: bad-res\n    description: "resource in sandbox"\n    type: resource\n    resource:\n      kind: Pod\n      name: web\n      namespace: lab-app\n    exists: true\n`,
      ),
    );
    const res = validateLabs(root);
    expect(
      res.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === 'checks.0.type' && p.message.includes('resource')),
    ).toBe(true);
  });

  it('rejects all invalid stage-C fixtures via validateLabs and labs:validate CLI', () => {
    const invalidRoot = path.resolve(import.meta.dirname, 'fixtures/labs-invalid');
    const fixtures = [
      { dir: 'm11/wrong-target', field: 'setup.steps.0.node' },
      { dir: 'm11/probe-in-dind', field: 'checks.0.type' },
      { dir: 'm11/resource-outside-k8s', field: 'checks.0.type' },
      { dir: 'm12/resource-ns-not-owned', field: 'checks.0.resource.namespace' },
    ];

    for (const fx of fixtures) {
      const fxDir = path.join(invalidRoot, fx.dir);
      const res = validateLabs(fxDir);
      expect(res.problems.length).toBeGreaterThan(0);
      expect(res.problems.some((p) => p.file.endsWith('lab.yaml') && p.field === fx.field)).toBe(true);
      expect(runLabsValidate(['--dir', fxDir])).toBe(1);
    }
  });

  it('rejects two k8s labs declaring the same lab-* namespace', () => {
    const makeK8sLab = (root: string, id: string, order: number, ns: string) => {
      const dir = path.join(root, 'm12', id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'lab.yaml'),
        `id: ${id}
title: "K8s lab ${id}"
module: 12
competencies:
  - net.12.pod-cni
kind: guided
level: 1
minutes: 5
order: ${order}
env: k8s
namespaces:
  - ${ns}
objectives:
  - "Test namespace uniqueness"
checks:
  - id: chk-1
    description: "exec"
    type: exec-output
    node: workstation
    argv:
      - /usr/local/bin/kubectl
      - version
    contains: "Client"
hints:
  - "h1"
  - "h2"
  - "h3"
`,
      );
      fs.writeFileSync(path.join(dir, 'lesson.md'), '# Lesson\n');
      fs.writeFileSync(
        path.join(dir, 'solution.yaml'),
        `steps:
  - node: workstation
    argv:
      - /usr/local/bin/kubectl
      - version
explanation: "Done."
`,
      );
    };

    const dupRoot = makeTempLabsTree();
    makeK8sLab(dupRoot, 'k8s-a', 1, 'lab-shared');
    makeK8sLab(dupRoot, 'k8s-b', 2, 'lab-shared');
    const dupRes = validateLabs(dupRoot);
    const nsProblems = dupRes.problems.filter((p) => p.field === 'namespaces');
    expect(nsProblems).toHaveLength(2);
    expect(nsProblems[0]?.message).toContain('lab-shared');
    expect(runLabsValidate(['--dir', dupRoot])).toBe(1);

    const okRoot = makeTempLabsTree();
    makeK8sLab(okRoot, 'k8s-a', 1, 'lab-one');
    makeK8sLab(okRoot, 'k8s-b', 2, 'lab-two');
    expect(validateLabs(okRoot).problems).toEqual([]);
    expect(runLabsValidate(['--dir', okRoot])).toBe(0);
  });
});
