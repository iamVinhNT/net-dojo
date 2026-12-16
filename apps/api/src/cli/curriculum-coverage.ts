import path from 'node:path';
import process from 'node:process';
import { computeCoverage, getDefaultCurriculumPath, loadCurriculum } from '../curriculum/index.js';
import { defaultLabsDir, validateLabs } from '../labs/loader/index.js';

const MIN_MODULE = 0;
const MAX_MODULE = 12;
const USAGE =
  'Usage: curriculum-coverage [--modules <list>] [--labs-dir <dir>] [--curriculum <file>]';

/**
 * Parses a module list such as `0-3`, `0,1,2,3`, `5`, or `0-2,5` into a set of module ids (0-12).
 */
export function parseModuleList(raw: string): Set<number> {
  if (raw.trim() === '') {
    throw new Error('Module list must not be empty');
  }

  const result = new Set<number>();
  for (const part of raw.split(',')) {
    const singleMatch = /^(\d+)$/.exec(part);
    if (singleMatch) {
      const n = Number(singleMatch[1]);
      if (n < MIN_MODULE || n > MAX_MODULE) {
        throw new Error(`Module id ${n} out of range (${MIN_MODULE}-${MAX_MODULE})`);
      }
      result.add(n);
      continue;
    }

    const rangeMatch = /^(\d+)-(\d+)$/.exec(part);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < MIN_MODULE || end > MAX_MODULE || start > end) {
        throw new Error(`Invalid module range "${part}" (expected ${MIN_MODULE}-${MAX_MODULE})`);
      }
      for (let n = start; n <= end; n += 1) {
        result.add(n);
      }
      continue;
    }

    throw new Error(`Malformed module token "${part}"`);
  }

  return result;
}

interface CliOptions {
  modules: Set<number>;
  labsDir: string;
  curriculumPath: string;
}

function parseCliArgs(args: string[]): CliOptions {
  let modules = new Set<number>(Array.from({ length: MAX_MODULE + 1 }, (_, i) => i));
  let labsDir = defaultLabsDir();
  let curriculumPath = getDefaultCurriculumPath();

  const readFlagValue = (flag: string, i: number): [string, number] => {
    const arg = args[i]!;
    if (arg.startsWith(`${flag}=`)) {
      const val = arg.slice(flag.length + 1);
      if (val === '') throw new Error(`Missing value for ${flag}`);
      return [val, i];
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith('-')) {
      throw new Error(`Missing value for ${flag}`);
    }
    return [next, i + 1];
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '--modules' || arg.startsWith('--modules=')) {
      const [val, nextIdx] = readFlagValue('--modules', i);
      modules = parseModuleList(val);
      i = nextIdx;
    } else if (arg === '--labs-dir' || arg.startsWith('--labs-dir=')) {
      const [val, nextIdx] = readFlagValue('--labs-dir', i);
      labsDir = path.resolve(val);
      i = nextIdx;
    } else if (arg === '--curriculum' || arg.startsWith('--curriculum=')) {
      const [val, nextIdx] = readFlagValue('--curriculum', i);
      curriculumPath = path.resolve(val);
      i = nextIdx;
    } else {
      throw new Error(`Unknown argument "${arg}"`);
    }
  }

  return { modules, labsDir, curriculumPath };
}

export function runCurriculumCoverage(args: string[] = process.argv.slice(2)): number {
  let options: CliOptions;
  try {
    options = parseCliArgs(args);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error(USAGE);
    return 2;
  }

  let curriculum;
  try {
    curriculum = loadCurriculum(options.curriculumPath);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }

  const labsResult = validateLabs(options.labsDir);
  if (labsResult.problems.length > 0) {
    console.error(`Lab validation failed with ${labsResult.problems.length} problem(s):`);
    for (const prob of labsResult.problems) {
      const fieldDesc = prob.field ? ` [${prob.field}]` : '';
      console.error(`  - ${prob.file}${fieldDesc}: ${prob.message}`);
    }
    return 1;
  }

  const report = computeCoverage(curriculum, labsResult.labs, options.modules);
  const checkedList = report.modules.map((m) => m.moduleId).join(', ');
  console.log(`Curriculum: ${curriculum.modules.length} modules (${options.curriculumPath})`);
  console.log(`Checked modules [${checkedList}]; labs dir: ${options.labsDir} (${report.totalLabs} lab(s))`);

  for (const mod of report.modules) {
    const status = mod.covered ? 'OK' : 'GAP';
    const buildCount = mod.counts.guided + mod.counts.drill;
    console.log(
      `  [${status}] m${String(mod.moduleId).padStart(2, '0')} (${mod.title}): ` +
        `guided ${mod.counts.guided}, drill ${mod.counts.drill}, incident ${mod.counts.incident} ` +
        `(build ${buildCount}/${mod.buildRequired}, incident ${mod.counts.incident}/${mod.incidentRequired})`,
    );
    if (mod.buildShortfall > 0) {
      console.error(`    - Missing ${mod.buildShortfall} guided/drill lab(s)`);
    }
    if (mod.incidentShortfall > 0) {
      console.error(`    - Missing ${mod.incidentShortfall} incident lab(s)`);
    }
    if (mod.missingCompetencies.length > 0) {
      console.error(`    - Uncovered competencies: ${mod.missingCompetencies.join(', ')}`);
    }
  }

  if (report.unknownCompetencies.length > 0) {
    console.error(`Unknown competency id(s) referenced by labs:`);
    for (const unk of report.unknownCompetencies) {
      console.error(`  - ${unk.id} (used in: ${unk.labIds.join(', ')})`);
    }
  }

  return report.ok ? 0 : 1;
}

const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith('curriculum-coverage.ts') ||
    process.argv[1].endsWith('curriculum-coverage.js'));

if (isMainModule) {
  process.exit(runCurriculumCoverage());
}
