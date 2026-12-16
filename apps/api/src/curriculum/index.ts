import fs from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { Curriculum, type Lab, type LabKind } from '@net-dojo/shared';
import { findRepoRoot } from '../config/paths.js';

/**
 * Returns default absolute path to curriculum/net-devops.yaml in the repository.
 */
export function getDefaultCurriculumPath(): string {
  return path.join(findRepoRoot(), 'curriculum', 'net-devops.yaml');
}

/**
 * Loads, parses and validates a curriculum file. Throws an Error that names the file and each issue.
 */
export function loadCurriculum(curriculumPath: string): Curriculum {
  const resolvedPath = path.resolve(curriculumPath);
  let parsed: unknown;
  try {
    parsed = yaml.parse(fs.readFileSync(resolvedPath, 'utf8'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot read curriculum file at "${resolvedPath}": ${msg}`, { cause: err });
  }

  const result = Curriculum.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid curriculum file at "${resolvedPath}":\n  ${issues.join('\n  ')}`);
  }
  return result.data;
}

export interface ModuleCoverage {
  moduleId: number;
  title: string;
  counts: Record<LabKind, number>;
  buildRequired: number;
  incidentRequired: number;
  buildShortfall: number;
  incidentShortfall: number;
  missingCompetencies: string[];
  covered: boolean;
}

export interface UnknownCompetency {
  id: string;
  labIds: string[];
}

export interface CoverageReport {
  modules: ModuleCoverage[];
  unknownCompetencies: UnknownCompetency[];
  totalLabs: number;
  ok: boolean;
}

/**
 * Computes curriculum coverage for `modules` (default: all modules in `curriculum`).
 * Rules (PRD Outcome 2, AC13):
 * - Module 0 needs >= 1 incident lab; modules 1-12 need >= 2 guided/drill labs and >= 1 incident lab.
 * - Every competency in a checked module must appear in `competencies` of at least one lab.
 * - Any lab naming a competency absent from the curriculum is an error regardless of `modules`.
 */
export function computeCoverage(
  curriculum: Curriculum,
  labs: Pick<Lab, 'id' | 'module' | 'kind' | 'competencies'>[],
  modules: ReadonlySet<number> = new Set(curriculum.modules.map((m) => m.id)),
): CoverageReport {
  const knownCompetencies = new Set(curriculum.modules.flatMap((m) => m.competencies.map((c) => c.id)));
  const unknownMap = new Map<string, Set<string>>();
  for (const lab of labs) {
    for (const compId of lab.competencies) {
      if (!knownCompetencies.has(compId)) {
        let labSet = unknownMap.get(compId);
        if (!labSet) {
          labSet = new Set<string>();
          unknownMap.set(compId, labSet);
        }
        labSet.add(lab.id);
      }
    }
  }

  const unknownCompetencies: UnknownCompetency[] = Array.from(unknownMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, labIds]) => ({ id, labIds: Array.from(labIds).sort() }));

  const moduleReports: ModuleCoverage[] = [];
  for (const mod of curriculum.modules) {
    if (!modules.has(mod.id)) continue;

    const modLabs = labs.filter((l) => l.module === mod.id);
    const counts: Record<LabKind, number> = { guided: 0, drill: 0, incident: 0 };
    for (const lab of modLabs) {
      counts[lab.kind] += 1;
    }

    const buildRequired = mod.id === 0 ? 0 : 2;
    const incidentRequired = 1;
    const buildShortfall = Math.max(0, buildRequired - (counts.guided + counts.drill));
    const incidentShortfall = Math.max(0, incidentRequired - counts.incident);

    const usedCompetencies = new Set(modLabs.flatMap((l) => l.competencies));
    const missingCompetencies = mod.competencies
      .map((c) => c.id)
      .filter((id) => !usedCompetencies.has(id));

    const covered =
      buildShortfall === 0 && incidentShortfall === 0 && missingCompetencies.length === 0;

    moduleReports.push({
      moduleId: mod.id,
      title: mod.title,
      counts,
      buildRequired,
      incidentRequired,
      buildShortfall,
      incidentShortfall,
      missingCompetencies,
      covered,
    });
  }

  const ok = moduleReports.every((m) => m.covered) && unknownCompetencies.length === 0;
  return {
    modules: moduleReports,
    unknownCompetencies,
    totalLabs: labs.length,
    ok,
  };
}
