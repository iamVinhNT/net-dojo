import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Curriculum, Lab, LabKind } from '@net-dojo/shared';
import { parseModuleList, runCurriculumCoverage } from '../src/cli/curriculum-coverage.js';
import { computeCoverage, getDefaultCurriculumPath, loadCurriculum } from '../src/curriculum/index.js';

type LabStub = Pick<Lab, 'id' | 'module' | 'kind' | 'competencies'>;

function makeCurriculum(): Curriculum {
  return {
    modules: Array.from({ length: 13 }, (_, id) => ({
      id,
      title: `Module ${id}`,
      competencies:
        id === 0
          ? [
              { id: 'net.0.layer-model', title: 'Layer model' },
              { id: 'net.0.debug-flow', title: 'Debug flow' },
            ]
          : [
              { id: `net.${id}.comp-a`, title: `Comp A ${id}` },
              { id: `net.${id}.comp-b`, title: `Comp B ${id}` },
              { id: `net.${id}.comp-c`, title: `Comp C ${id}` },
            ],
    })),
  };
}

function makeLab(id: string, module: number, kind: LabKind, competencies: string[]): LabStub {
  return { id, module, kind, competencies };
}

describe('curriculum/net-devops.yaml', () => {
  it('parses with the shared Curriculum schema and has 13 modules (0-12)', () => {
    const curriculum = loadCurriculum(getDefaultCurriculumPath());
    expect(curriculum.modules).toHaveLength(13);
    expect(curriculum.modules.map((m) => m.id)).toEqual(Array.from({ length: 13 }, (_, i) => i));
  });

  it('throws an Error naming the file and issues for an invalid curriculum', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-curr-err-'));
    try {
      const badPath = path.join(tmp, 'bad.yaml');
      fs.writeFileSync(badPath, 'modules: []\n', 'utf8');
      expect(() => loadCurriculum(badPath)).toThrow(/bad\.yaml/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('computeCoverage', () => {
  it('passes for modules 0-3 with the planned stage A lab mix', () => {
    const curriculum = loadCurriculum(getDefaultCurriculumPath());
    const labs: LabStub[] = [
      // Module 0: 1 incident covering both m0 competencies
      makeLab('m0-inc', 0, 'incident', ['net.0.layer-model', 'net.0.debug-flow']),
      // Module 1: 2 build + 1 incident
      makeLab('m1-b1', 1, 'guided', ['net.1.ipv4-cidr']),
      makeLab('m1-b2', 1, 'drill', ['net.1.arp-gateway']),
      makeLab('m1-inc', 1, 'incident', ['net.1.subnet-debug']),
      // Module 2: 2 build + 1 incident
      makeLab('m2-b1', 2, 'guided', ['net.2.netns-veth']),
      makeLab('m2-b2', 2, 'guided', ['net.2.bridge-forward']),
      makeLab('m2-inc', 2, 'incident', ['net.2.linux-net-debug']),
      // Module 3: 2 build + 1 incident
      makeLab('m3-b1', 3, 'guided', ['net.3.snat-masquerade']),
      makeLab('m3-b2', 3, 'drill', ['net.3.dnat-port-forward']),
      makeLab('m3-inc', 3, 'incident', ['net.3.nat-conntrack-debug']),
    ];

    const report = computeCoverage(curriculum, labs, new Set([0, 1, 2, 3]));
    expect(report.ok).toBe(true);
    expect(report.unknownCompetencies).toEqual([]);
    expect(report.modules.every((m) => m.covered)).toBe(true);
  });

  it('passes module 0 with a single incident lab', () => {
    const curriculum = makeCurriculum();
    const labs: LabStub[] = [
      makeLab('m0-inc', 0, 'incident', ['net.0.layer-model', 'net.0.debug-flow']),
    ];
    const report = computeCoverage(curriculum, labs, new Set([0]));
    expect(report.ok).toBe(true);
    expect(report.modules[0]?.buildRequired).toBe(0);
    expect(report.modules[0]?.incidentRequired).toBe(1);
  });

  it('fails when an incident lab is missing', () => {
    const curriculum = makeCurriculum();
    const labs: LabStub[] = [
      makeLab('m1-b1', 1, 'guided', ['net.1.comp-a', 'net.1.comp-b']),
      makeLab('m1-b2', 1, 'drill', ['net.1.comp-c']),
    ];
    const report = computeCoverage(curriculum, labs, new Set([1]));
    expect(report.ok).toBe(false);
    expect(report.modules[0]?.incidentShortfall).toBe(1);
    expect(report.modules[0]?.buildShortfall).toBe(0);
    expect(report.modules[0]?.covered).toBe(false);
  });

  it('fails when only one build lab is present in a non-zero module', () => {
    const curriculum = makeCurriculum();
    const labs: LabStub[] = [
      makeLab('m1-b1', 1, 'guided', ['net.1.comp-a', 'net.1.comp-b']),
      makeLab('m1-inc', 1, 'incident', ['net.1.comp-c']),
    ];
    const report = computeCoverage(curriculum, labs, new Set([1]));
    expect(report.ok).toBe(false);
    expect(report.modules[0]?.buildShortfall).toBe(1);
    expect(report.modules[0]?.incidentShortfall).toBe(0);
  });

  it('fails when a competency is uncovered', () => {
    const curriculum = makeCurriculum();
    const labs: LabStub[] = [
      makeLab('m1-b1', 1, 'guided', ['net.1.comp-a']),
      makeLab('m1-b2', 1, 'drill', ['net.1.comp-a']),
      makeLab('m1-inc', 1, 'incident', ['net.1.comp-b']),
    ];
    const report = computeCoverage(curriculum, labs, new Set([1]));
    expect(report.ok).toBe(false);
    expect(report.modules[0]?.missingCompetencies).toEqual(['net.1.comp-c']);
  });

  it('fails when any lab references an unknown competency id regardless of checked modules', () => {
    const curriculum = makeCurriculum();
    const labs: LabStub[] = [
      makeLab('m0-inc', 0, 'incident', ['net.0.layer-model', 'net.0.debug-flow']),
      makeLab('m5-extra', 5, 'guided', ['net.5.does-not-exist']),
    ];
    const report = computeCoverage(curriculum, labs, new Set([0]));
    expect(report.ok).toBe(false);
    expect(report.unknownCompetencies).toEqual([
      { id: 'net.5.does-not-exist', labIds: ['m5-extra'] },
    ]);
  });
});

describe('parseModuleList', () => {
  it('parses single, comma-separated, range, and mixed forms', () => {
    expect(Array.from(parseModuleList('5'))).toEqual([5]);
    expect(Array.from(parseModuleList('0,1,2,3'))).toEqual([0, 1, 2, 3]);
    expect(Array.from(parseModuleList('0-3'))).toEqual([0, 1, 2, 3]);
    expect(Array.from(parseModuleList('0-2,5,10-12'))).toEqual([0, 1, 2, 5, 10, 11, 12]);
  });

  it('rejects malformed or out-of-range module lists', () => {
    for (const bad of ['', '   ', '13', '-1', '0-13', '3-1', '0,,1', 'abc', '1-2-3']) {
      expect(() => parseModuleList(bad)).toThrow();
    }
  });
});

describe('runCurriculumCoverage CLI', () => {
  let tmp: string;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-curr-cli-'));
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function writeTempCurriculum(filePath: string): void {
    const modules = Array.from({ length: 13 }, (_, id) => ({
      id,
      title: `Module ${id}`,
      competencies:
        id === 0
          ? [{ id: 'net.0.debug', title: 'Debug' }]
          : [{ id: `net.${id}.skill`, title: `Skill ${id}` }],
    }));
    fs.writeFileSync(filePath, JSON.stringify({ modules }), 'utf8');
  }

  function writeTempLab(labsDir: string, moduleNum: number, id: string, kind: LabKind, comp: string): void {
    const dir = path.join(labsDir, `m${String(moduleNum).padStart(2, '0')}`, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'lab.yaml'),
      [
        `id: ${id}`,
        `title: "Lab ${id}"`,
        `module: ${moduleNum}`,
        `competencies:`,
        `  - ${comp}`,
        `kind: ${kind}`,
        `level: 1`,
        `minutes: 10`,
        `env: sandbox`,
        `objectives:`,
        `  - "Objective"`,
        `topology:`,
        `  nodes:`,
        `    - n1`,
        `checks:`,
        `  - id: c1`,
        `    description: "Check"`,
        `    type: exec-output`,
        `    node: n1`,
        `    argv: ["/bin/echo", "ok"]`,
        `    equals: "ok"`,
        `hints:`,
        `  - "h1"`,
        `  - "h2"`,
        `  - "h3"`,
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(path.join(dir, 'lesson.md'), '# Lesson\n\nContent.\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'solution.yaml'),
      [
        `steps:`,
        `  - node: n1`,
        `    argv: ["/bin/echo", "ok"]`,
        `explanation: "Done"`,
      ].join('\n'),
      'utf8',
    );
  }

  it('exits 0 when checked modules are covered and 1 when a gap exists', () => {
    const currPath = path.join(tmp, 'curr.yaml');
    const labsDir = path.join(tmp, 'labs');
    writeTempCurriculum(currPath);

    writeTempLab(labsDir, 0, 'm0-inc', 'incident', 'net.0.debug');
    writeTempLab(labsDir, 1, 'm1-b1', 'guided', 'net.1.skill');
    writeTempLab(labsDir, 1, 'm1-b2', 'drill', 'net.1.skill');
    writeTempLab(labsDir, 1, 'm1-inc', 'incident', 'net.1.skill');

    const passCode = runCurriculumCoverage([
      '--modules',
      '0-1',
      '--labs-dir',
      labsDir,
      '--curriculum',
      currPath,
    ]);
    expect(passCode).toBe(0);
    expect(logSpy.mock.calls.flat().join('\n')).toContain('[OK] m00');
    expect(logSpy.mock.calls.flat().join('\n')).toContain('[OK] m01');

    // Module 2 has no labs -> exits 1
    const failCode = runCurriculumCoverage([
      '--modules',
      '0-2',
      '--labs-dir',
      labsDir,
      '--curriculum',
      currPath,
    ]);
    expect(failCode).toBe(1);
    expect(errorSpy.mock.calls.flat().join('\n')).toContain('Uncovered competencies: net.2.skill');
  });

  it('treats a missing labs directory as 0 labs (exits 1, does not crash)', () => {
    const currPath = path.join(tmp, 'curr.yaml');
    writeTempCurriculum(currPath);
    const code = runCurriculumCoverage([
      '--modules',
      '0',
      '--labs-dir',
      path.join(tmp, 'missing-labs'),
      '--curriculum',
      currPath,
    ]);
    expect(code).toBe(1);
    expect(logSpy.mock.calls.flat().join('\n')).toContain('0 lab(s)');
  });

  it('exits 2 with usage on malformed --modules', () => {
    const code = runCurriculumCoverage(['--modules', '99']);
    expect(code).toBe(2);
    expect(errorSpy.mock.calls.flat().join('\n')).toContain('Usage:');
  });
});
