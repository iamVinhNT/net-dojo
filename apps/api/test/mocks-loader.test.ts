import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findRepoRoot } from '../src/config/paths.js';
import { MocksResponse } from '@net-dojo/shared';
import { clearLabCache, reloadLabs, validateLabs } from '../src/labs/loader/index.js';
import { buildServer } from '../src/server/index.js';
import { injectLocal } from './helpers/inject.js';

// Task 6 of docs/plans/2026-12-16-phase4-stage-b.md: labs/mock/<id>/ loads as a mock, never into the catalog.

const FIXTURE = path.join(findRepoRoot(), 'apps/api/test/fixtures/mocks');
const tmpDirs: string[] = [];

function copyFixture(): { root: string; mockDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-mocks-'));
  tmpDirs.push(root);
  fs.cpSync(FIXTURE, root, { recursive: true });
  return { root, mockDir: path.join(root, 'mock', 'fixture-mock') };
}

function edit(file: string, from: string, to: string): void {
  const s = fs.readFileSync(file, 'utf8');
  expect(s.includes(from), `${from} in ${file}`).toBe(true);
  fs.writeFileSync(file, s.replace(from, to));
}

const problems = (root: string) => validateLabs(root).problems.map((p) => `${p.file.split('/').slice(-2).join('/')} ${p.field ?? ''}`.trim());

afterEach(() => {
  while (tmpDirs.length > 0) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('mock loader', () => {
  it('loads the fixture mock with 8 incidents in slot order, outside the lab catalog', () => {
    const res = validateLabs(FIXTURE);
    expect(res.problems).toEqual([]);
    expect(res.labs).toEqual([]);
    expect(res.mocks).toHaveLength(1);
    expect(res.mocks[0]!.id).toBe('fixture-mock');
    expect(res.mocks[0]!.labs.map((l) => l.id)).toEqual(Array.from({ length: 8 }, (_, i) => `i${i + 1}-missing-addr`));
  });

  it('rejects an incident node without its slot prefix', () => {
    const { root, mockDir } = copyFixture();
    for (const f of ['lab.yaml', 'solution.yaml']) {
      const file = path.join(mockDir, 'i3-missing-addr', f);
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('i3-b', 'b3'));
    }
    expect(problems(root)).toContain('i3-missing-addr/lab.yaml topology.nodes.1');
  });

  it('rejects an incident outside modules 1-10 (AC24)', () => {
    const { root, mockDir } = copyFixture();
    const lab = path.join(mockDir, 'i2-missing-addr/lab.yaml');
    edit(lab, 'module: 1', 'module: 11');
    edit(lab, 'net.1.subnet-debug', 'net.11.docker-nat-rules');
    expect(problems(root)).toEqual(['i2-missing-addr/lab.yaml module']);
  });

  it('rejects incidents whose addresses overlap (AC20)', () => {
    const { root, mockDir } = copyFixture();
    edit(path.join(mockDir, 'i2-missing-addr/lab.yaml'), '10.202.0.1/24', '10.201.0.9/24');
    expect(problems(root)).toEqual(['fixture-mock/mock.yaml incidents']);
  });

  it('rejects a mock with 7 incidents, an id that does not match its folder, and an unlisted folder', () => {
    const { root, mockDir } = copyFixture();
    const mockYaml = path.join(mockDir, 'mock.yaml');
    edit(mockYaml, '  - lab: i8-missing-addr\n    weight: 2\n', '');
    expect(problems(root)).toEqual(['fixture-mock/mock.yaml incidents']);

    const second = copyFixture();
    edit(path.join(second.mockDir, 'mock.yaml'), 'id: fixture-mock', 'id: other-mock');
    fs.mkdirSync(path.join(second.mockDir, 'stray'));
    expect(problems(second.root)).toEqual(['fixture-mock/mock.yaml id', 'fixture-mock/stray']);
  });

  it('rejects a catalog lab whose id uses the incident prefix', () => {
    const { root } = copyFixture();
    const dir = path.join(root, 'm01', 'i1-missing-addr');
    fs.cpSync(path.join(FIXTURE, 'mock/fixture-mock/i1-missing-addr'), dir, { recursive: true });
    const found = problems(root);
    expect(found).toContain('i1-missing-addr/lab.yaml id');
    // Also a duplicate of the exam incident with the same id.
    expect(validateLabs(root).problems.filter((p) => p.message.startsWith('Duplicate lab id'))).toHaveLength(2);
  });
});

describe('GET /api/mocks and lab routes', () => {
  afterEach(() => clearLabCache());

  it('lists the mock with slots and weights, and lab routes do not serve incidents', async () => {
    reloadLabs(FIXTURE);
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/mocks');
    expect(res.statusCode).toBe(200);
    const [mock] = MocksResponse.parse(JSON.parse(res.body));
    expect(mock).toMatchObject({ id: 'fixture-mock', minutes: 60, passPercent: 70 });
    expect(mock!.incidents.map((i) => [i.slot, i.lab, i.weight])).toEqual(
      Array.from({ length: 8 }, (_, i) => [i + 1, `i${i + 1}-missing-addr`, i < 7 ? 1 : 2]),
    );
    expect((await injectLocal(server, '/api/labs')).body).toBe('[]');
    expect((await injectLocal(server, '/api/labs/i1-missing-addr')).statusCode).toBe(404);
  });
});
