import fs from 'node:fs';
import path from 'node:path';
import {
  ENV_TARGETS,
  Lab,
  LabSolution,
  MockDefinition,
  incidentIssues,
  overlappingIncidents,
  splitInterfaceRef,
} from '@net-dojo/shared';
import { findRepoRoot } from '../../config/paths.js';
import { parseStrictSingleYaml } from './yaml-strict.js';

export { parseStrictYaml, parseStrictSingleYaml, ambiguousTextProblems } from './yaml-strict.js';

export const MAX_LAB_FILE_BYTES = 256 * 1024;

export interface LabProblem {
  file: string;
  field?: string;
  message: string;
}

export interface LoadedLab extends Lab {
  dir: string;
  lesson: string;
  solution: LabSolution;
}

/** A mock exam: labs/mock/<id>/mock.yaml and its incident labs, in slot order (docs/ARCHITECTURE.md "Thi thử"). */
export interface LoadedMock extends MockDefinition {
  dir: string;
  labs: LoadedLab[];
}

export interface ValidateLabsResult {
  /** The lab catalog; exam incidents are never in it. */
  labs: LoadedLab[];
  mocks: LoadedMock[];
  problems: LabProblem[];
}

/** Folder under labs/ that holds the mock exams instead of a module. */
export const MOCK_DIR = 'mock';
/** Lab ids of this shape belong to exam incidents only. */
const INCIDENT_ID = /^i\d+-/;

export class LabValidationError extends Error {
  public readonly problems: LabProblem[];

  constructor(message: string, problems: LabProblem[] = []) {
    super(message);
    this.name = 'LabValidationError';
    this.problems = problems;
  }
}

/**
 * Module directories under `labs/` use zero-padded two-digit names: `m00`, `m01`, ..., `m12`
 * (layout: `labs/m01/<id>/{lab.yaml,lesson.md,solution.yaml}`).
 */
export function expectedModuleDir(moduleNum: number): string {
  return `m${String(moduleNum).padStart(2, '0')}`;
}

function tryFindRepoRoot(): string | undefined {
  try {
    return findRepoRoot();
  } catch {
    return undefined;
  }
}

function formatProblemFile(absPath: string, repoRoot?: string): string {
  if (repoRoot) {
    const rel = path.relative(repoRoot, absPath);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
  }
  return absPath;
}

function isSymbolicLink(filePath: string): boolean {
  try {
    return fs.lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

function readLabFile(
  filePath: string,
  fileLabel: string,
  displayFile: string,
  problems: LabProblem[],
): string | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(filePath);
  } catch {
    problems.push({
      file: displayFile,
      message: `Required file ${fileLabel} does not exist`,
    });
    return undefined;
  }

  if (stat.isSymbolicLink()) {
    problems.push({
      file: displayFile,
      message: `${fileLabel} must not be a symbolic link`,
    });
    return undefined;
  }

  if (!stat.isFile()) {
    problems.push({
      file: displayFile,
      message: `${fileLabel} must be a regular file`,
    });
    return undefined;
  }

  if (stat.size > MAX_LAB_FILE_BYTES) {
    problems.push({
      file: displayFile,
      message: `${fileLabel} exceeds maximum size of 256 KiB (${stat.size} bytes)`,
    });
    return undefined;
  }

  return fs.readFileSync(filePath, 'utf8');
}

function collectNodeInterfaces(lab: Lab): Map<string, Set<string>> {
  const nodeIfaces = new Map<string, Set<string>>();
  if (!lab.topology) return nodeIfaces;

  const addRef = (ref: string) => {
    const parsed = splitInterfaceRef(ref);
    if (!parsed) return;
    let set = nodeIfaces.get(parsed.node);
    if (!set) {
      set = new Set<string>();
      nodeIfaces.set(parsed.node, set);
    }
    set.add(parsed.iface);
  };

  for (const link of lab.topology.links) {
    if ('bridge' in link) {
      for (const member of link.members) addRef(member);
    } else {
      addRef(link.a);
      addRef(link.b);
    }
  }
  return nodeIfaces;
}

/**
 * Validates and loads a single lab from `labDir` (`{lab.yaml,lesson.md,solution.yaml}`).
 */
export function validateLab(
  labDir: string,
  options: { repoRoot?: string; incident?: boolean } = {},
): { lab?: LoadedLab; detectedId?: string; problems: LabProblem[] } {
  const repoRoot = options.repoRoot ?? tryFindRepoRoot();
  const problems: LabProblem[] = [];
  const resolvedDir = path.resolve(labDir);
  const labYamlPath = path.join(resolvedDir, 'lab.yaml');
  const solutionYamlPath = path.join(resolvedDir, 'solution.yaml');
  const lessonPath = path.join(resolvedDir, 'lesson.md');

  const labYamlFile = formatProblemFile(labYamlPath, repoRoot);
  const solutionYamlFile = formatProblemFile(solutionYamlPath, repoRoot);
  const lessonFile = formatProblemFile(lessonPath, repoRoot);

  if (isSymbolicLink(resolvedDir)) {
    return {
      problems: [
        {
          file: formatProblemFile(resolvedDir, repoRoot),
          message: 'Lab directory must not be a symbolic link',
        },
      ],
    };
  }

  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    return {
      problems: [
        {
          file: formatProblemFile(resolvedDir, repoRoot),
          message: `Lab directory does not exist or is not a directory`,
        },
      ],
    };
  }

  // 1. lab.yaml presence, size check & strict YAML parsing
  let parsedLabYaml: unknown = undefined;
  const rawLabContent = readLabFile(labYamlPath, 'lab.yaml', labYamlFile, problems);
  if (rawLabContent !== undefined) {
    const strict = parseStrictSingleYaml(rawLabContent);
    if (strict.problems.length > 0) {
      for (const msg of strict.problems) {
        problems.push({ file: labYamlFile, message: msg });
      }
    } else {
      parsedLabYaml = strict.value;
    }
  }

  // 2. Validate lab.yaml against Lab schema
  let validLab: Lab | undefined = undefined;
  if (parsedLabYaml !== undefined) {
    const parseResult = Lab.safeParse(parsedLabYaml);
    if (!parseResult.success) {
      for (const issue of parseResult.error.issues) {
        problems.push({
          file: labYamlFile,
          field: issue.path.length > 0 ? issue.path.join('.') : undefined,
          message: issue.message,
        });
      }
    } else {
      validLab = parseResult.data;
    }
  }

  // Check directory naming (id and module) even if schema failed partially
  const parsedObj =
    typeof parsedLabYaml === 'object' && parsedLabYaml !== null
      ? (parsedLabYaml as Record<string, unknown>)
      : undefined;
  const rawId = validLab?.id ?? (typeof parsedObj?.id === 'string' ? parsedObj.id : undefined);
  const rawModule =
    validLab?.module ??
    (typeof parsedObj?.module === 'number' && Number.isInteger(parsedObj.module)
      ? parsedObj.module
      : undefined);

  const dirName = path.basename(resolvedDir);
  const parentDirName = path.basename(path.dirname(resolvedDir));

  if (rawId && rawId !== dirName) {
    problems.push({
      file: labYamlFile,
      field: 'id',
      message: `Lab id '${rawId}' does not match directory name '${dirName}'`,
    });
  }

  if (rawModule !== undefined && !options.incident) {
    const expectedModule = expectedModuleDir(rawModule);
    if (parentDirName !== expectedModule) {
      problems.push({
        file: labYamlFile,
        field: 'module',
        message: `Lab module ${rawModule} does not match parent directory '${parentDirName}' (expected '${expectedModule}')`,
      });
    }
  }

  // 3. lesson.md presence, size check & non-empty
  const lessonContent = readLabFile(lessonPath, 'lesson.md', lessonFile, problems) ?? '';
  if (fs.existsSync(lessonPath) && !isSymbolicLink(lessonPath) && lessonContent !== '' && lessonContent.trim().length === 0) {
    problems.push({
      file: lessonFile,
      message: 'Required file lesson.md must not be empty',
    });
  }

  // 4. solution.yaml presence, size check, strict YAML parsing & LabSolution schema
  let parsedSolutionYaml: unknown = undefined;
  const rawSolutionContent = readLabFile(solutionYamlPath, 'solution.yaml', solutionYamlFile, problems);
  if (rawSolutionContent !== undefined) {
    const strict = parseStrictSingleYaml(rawSolutionContent);
    if (strict.problems.length > 0) {
      for (const msg of strict.problems) {
        problems.push({ file: solutionYamlFile, message: msg });
      }
    } else {
      parsedSolutionYaml = strict.value;
    }
  }

  let validSolution: LabSolution | undefined = undefined;
  if (parsedSolutionYaml !== undefined) {
    const parseResult = LabSolution.safeParse(parsedSolutionYaml);
    if (!parseResult.success) {
      for (const issue of parseResult.error.issues) {
        problems.push({
          file: solutionYamlFile,
          field: issue.path.length > 0 ? issue.path.join('.') : undefined,
          message: issue.message,
        });
      }
    } else {
      validSolution = parseResult.data;
    }
  }

  // 5. Whole-lab cross-checks
  if (validLab) {
    validLab.setup.steps.forEach((step, i) => {
      if ('argv' in step && !step.argv[0]?.startsWith('/')) {
        problems.push({
          file: labYamlFile,
          field: `setup.steps.${i}.argv.0`,
          message: `Setup step argv[0] must be an absolute path (got '${step.argv[0] ?? ''}')`,
        });
      }
    });

    validSolution?.steps.forEach((step, i) => {
      if ('argv' in step && !step.argv[0]?.startsWith('/')) {
        problems.push({
          file: solutionYamlFile,
          field: `steps.${i}.argv.0`,
          message: `Solution step argv[0] must be an absolute path (got '${step.argv[0] ?? ''}')`,
        });
      }
    });

    validLab.checks.forEach((check, i) => {
      if (check.type === 'exec-output' && !check.argv[0]?.startsWith('/')) {
        problems.push({
          file: labYamlFile,
          field: `checks.${i}.argv.0`,
          message: `Check '${check.id}' argv[0] must be an absolute path (got '${check.argv[0] ?? ''}')`,
        });
      }
    });

    if (validLab.prerequisites?.includes(validLab.id)) {
      problems.push({
        file: labYamlFile,
        field: 'prerequisites',
        message: `Lab '${validLab.id}' cannot list itself in prerequisites`,
      });
    }

    if (validLab.topology) {
      const nodes = new Set(validLab.topology.nodes);
      const nodeIfaces = collectNodeInterfaces(validLab);

      if (validSolution) {
        validSolution.steps.forEach((step, i) => {
          if (!nodes.has(step.node)) {
            problems.push({
              file: solutionYamlFile,
              field: `steps.${i}.node`,
              message: `Solution step references unknown node '${step.node}'`,
            });
          }
        });
      }

      for (const [node, routes] of Object.entries(validLab.topology.routes)) {
        routes.forEach((route, i) => {
          if (route.dev !== undefined && !nodeIfaces.get(node)?.has(route.dev)) {
            problems.push({
              file: labYamlFile,
              field: `topology.routes.${node}.${i}.dev`,
              message: `Node '${node}' does not have interface '${route.dev}' in topology`,
            });
          }
        });
      }

      validLab.checks.forEach((check, i) => {
        if (check.type === 'route-via' && check.dev !== undefined) {
          if (!nodeIfaces.get(check.from)?.has(check.dev)) {
            problems.push({
              file: labYamlFile,
              field: `checks.${i}.dev`,
              message: `Node '${check.from}' does not have interface '${check.dev}' in topology`,
            });
          }
        }
      });
    } else if (validLab.env !== 'sandbox' && validSolution) {
      const targets: readonly string[] = ENV_TARGETS[validLab.env];
      validSolution.steps.forEach((step, i) => {
        if (!targets.includes(step.node)) {
          problems.push({
            file: solutionYamlFile,
            field: `steps.${i}.node`,
            message: `Solution step target '${step.node}' is not valid in env ${validLab.env} (expected ${targets.join(', ')})`,
          });
        }
      });
    }
  }

  const detectedId = rawId ?? (fs.existsSync(labYamlPath) ? dirName : undefined);

  if (problems.length > 0 || !validLab || !validSolution) {
    return { detectedId, problems };
  }

  return {
    lab: {
      ...validLab,
      dir: resolvedDir,
      lesson: lessonContent,
      solution: validSolution,
    },
    detectedId,
    problems: [],
  };
}

/**
 * Validates all labs under `rootDir` (`labs/<module>/<id>/`, or a single lab directory).
 * Missing or empty `rootDir` is valid (0 labs).
 */
export function validateLabs(rootDir: string): ValidateLabsResult {
  const repoRoot = tryFindRepoRoot();
  const resolvedRoot = path.resolve(rootDir);
  const problems: LabProblem[] = [];

  if (!fs.existsSync(resolvedRoot)) {
    return { labs: [], mocks: [], problems: [] };
  }

  // Allow validating a single lab directory directly
  if (fs.existsSync(path.join(resolvedRoot, 'lab.yaml'))) {
    const single = validateLab(resolvedRoot, { repoRoot });
    return {
      labs: single.lab ? [single.lab] : [],
      mocks: [],
      problems: single.problems,
    };
  }

  const labDirs: string[] = [];
  const moduleEntries = fs.readdirSync(resolvedRoot, { withFileTypes: true });
  for (const moduleEntry of moduleEntries) {
    if (moduleEntry.name.startsWith('.') || moduleEntry.name === MOCK_DIR) continue;
    const moduleDir = path.join(resolvedRoot, moduleEntry.name);
    if (moduleEntry.isSymbolicLink()) {
      problems.push({
        file: formatProblemFile(moduleDir, repoRoot),
        message: 'Module directory must not be a symbolic link',
      });
      continue;
    }
    if (!moduleEntry.isDirectory()) continue;

    const labEntries = fs.readdirSync(moduleDir, { withFileTypes: true });
    for (const labEntry of labEntries) {
      if (labEntry.name.startsWith('.')) continue;
      const labDir = path.join(moduleDir, labEntry.name);
      if (labEntry.isSymbolicLink()) {
        problems.push({
          file: formatProblemFile(labDir, repoRoot),
          message: 'Lab directory must not be a symbolic link',
        });
        continue;
      }
      if (!labEntry.isDirectory()) continue;
      labDirs.push(labDir);
    }
  }

  labDirs.sort();

  const loadedLabs: LoadedLab[] = [];
  const attemptedIds = new Set<string>();
  for (const labDir of labDirs) {
    const res = validateLab(labDir, { repoRoot });
    problems.push(...res.problems);
    if (res.detectedId) attemptedIds.add(res.detectedId);
    if (res.lab) loadedLabs.push(res.lab);
  }

  const mockResult = validateMocks(path.join(resolvedRoot, MOCK_DIR), repoRoot);
  problems.push(...mockResult.problems);
  const incidentLabs = mockResult.mocks.flatMap((m) => m.labs);

  for (const lab of loadedLabs) {
    if (INCIDENT_ID.test(lab.id)) {
      problems.push({
        file: formatProblemFile(path.join(lab.dir, 'lab.yaml'), repoRoot),
        field: 'id',
        message: `Lab id '${lab.id}' looks like an exam incident (iN-); only labs under labs/${MOCK_DIR}/ may use it`,
      });
    }
  }

  // Cross-lab 1: unique lab ids across the tree, exam incidents included
  const idMap = new Map<string, LoadedLab[]>();
  for (const lab of [...loadedLabs, ...incidentLabs]) {
    idMap.set(lab.id, [...(idMap.get(lab.id) ?? []), lab]);
  }
  for (const [id, group] of idMap) {
    if (group.length < 2) continue;
    for (const lab of group) {
      problems.push({
        file: formatProblemFile(path.join(lab.dir, 'lab.yaml'), repoRoot),
        field: 'id',
        message: `Duplicate lab id '${id}'`,
      });
    }
  }

  // Cross-lab 2: unique order within a module
  const orderMap = new Map<string, LoadedLab[]>();
  for (const lab of loadedLabs) {
    if (lab.order === undefined) continue;
    const key = `${lab.module}:${lab.order}`;
    orderMap.set(key, [...(orderMap.get(key) ?? []), lab]);
  }
  for (const group of orderMap.values()) {
    if (group.length < 2) continue;
    const ids = group.map((l) => l.id).join(', ');
    for (const lab of group) {
      problems.push({
        file: formatProblemFile(path.join(lab.dir, 'lab.yaml'), repoRoot),
        field: 'order',
        message: `Duplicate order ${lab.order} in module ${lab.module}: ${ids}`,
      });
    }
  }

  // Cross-lab 3: unique lab-* namespaces across all labs (Reset of one would wipe another)
  const nsMap = new Map<string, LoadedLab[]>();
  for (const lab of [...loadedLabs, ...incidentLabs]) {
    for (const ns of lab.namespaces ?? []) {
      nsMap.set(ns, [...(nsMap.get(ns) ?? []), lab]);
    }
  }
  for (const [ns, group] of nsMap) {
    if (group.length < 2) continue;
    const ids = group.map((l) => l.id).join(', ');
    for (const lab of group) {
      problems.push({
        file: formatProblemFile(path.join(lab.dir, 'lab.yaml'), repoRoot),
        field: 'namespaces',
        message: `Duplicate lab namespace '${ns}' shared by: ${ids}`,
      });
    }
  }

  // Cross-lab 4: prerequisites reference existing labs (skip if present on disk but failed validation)
  const knownOrAttemptedIds = new Set([...loadedLabs.map((l) => l.id), ...attemptedIds]);
  for (const lab of loadedLabs) {
    for (const prereq of lab.prerequisites ?? []) {
      if (prereq !== lab.id && !knownOrAttemptedIds.has(prereq)) {
        problems.push({
          file: formatProblemFile(path.join(lab.dir, 'lab.yaml'), repoRoot),
          field: 'prerequisites',
          message: `Lab '${lab.id}' references non-existent prerequisite '${prereq}'`,
        });
      }
    }
  }

  // Cross-lab 5: prerequisites form no cycle
  const graph = new Map<string, string[]>();
  for (const lab of loadedLabs) {
    graph.set(lab.id, lab.prerequisites ?? []);
  }
  const visited = new Map<string, 'visiting' | 'visited'>();
  const stack: string[] = [];

  function dfs(node: string): void {
    visited.set(node, 'visiting');
    stack.push(node);
    try {
      for (const neighbor of graph.get(node) ?? []) {
        const state = visited.get(neighbor);
        if (state === 'visiting') {
          const cycle = stack.slice(stack.indexOf(neighbor)).concat(neighbor).join(' -> ');
          const labObj = loadedLabs.find((l) => l.id === node);
          problems.push({
            file: formatProblemFile(path.join(labObj?.dir ?? resolvedRoot, 'lab.yaml'), repoRoot),
            field: 'prerequisites',
            message: `Prerequisite cycle detected: ${cycle}`,
          });
        } else if (!state) {
          dfs(neighbor);
        }
      }
    } finally {
      stack.pop();
      visited.set(node, 'visited');
    }
  }

  for (const id of graph.keys()) {
    if (!visited.has(id)) dfs(id);
  }

  return { labs: loadedLabs, mocks: mockResult.mocks, problems };
}

/** Validates every mock under `mockRoot` (labs/mock/). Missing `mockRoot` is valid (no mocks). */
export function validateMocks(mockRoot: string, repoRoot?: string): { mocks: LoadedMock[]; problems: LabProblem[] } {
  const problems: LabProblem[] = [];
  const mocks: LoadedMock[] = [];
  if (!fs.existsSync(mockRoot)) return { mocks, problems };
  if (isSymbolicLink(mockRoot)) {
    return { mocks, problems: [{ file: formatProblemFile(mockRoot, repoRoot), message: 'Mock directory must not be a symbolic link' }] };
  }

  for (const entry of fs.readdirSync(mockRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const mockDir = path.join(mockRoot, entry.name);
    if (entry.isSymbolicLink()) {
      problems.push({ file: formatProblemFile(mockDir, repoRoot), message: 'Mock directory must not be a symbolic link' });
      continue;
    }
    if (!entry.isDirectory()) continue;

    const mockYamlPath = path.join(mockDir, 'mock.yaml');
    const mockFile = formatProblemFile(mockYamlPath, repoRoot);
    const raw = readLabFile(mockYamlPath, 'mock.yaml', mockFile, problems);
    if (raw === undefined) continue;
    const strict = parseStrictSingleYaml(raw);
    if (strict.problems.length > 0) {
      problems.push(...strict.problems.map((message) => ({ file: mockFile, message })));
      continue;
    }
    const parsed = MockDefinition.safeParse(strict.value);
    if (!parsed.success) {
      problems.push(
        ...parsed.error.issues.map((issue) => ({
          file: mockFile,
          field: issue.path.length > 0 ? issue.path.join('.') : undefined,
          message: issue.message,
        })),
      );
      continue;
    }
    const mock = parsed.data;
    if (mock.id !== entry.name) {
      problems.push({ file: mockFile, field: 'id', message: `Mock id '${mock.id}' does not match directory name '${entry.name}'` });
    }

    const listed = new Set(mock.incidents.map((i) => i.lab));
    for (const sub of fs.readdirSync(mockDir, { withFileTypes: true })) {
      if (sub.name.startsWith('.') || !(sub.isDirectory() || sub.isSymbolicLink())) continue;
      if (!listed.has(sub.name)) {
        problems.push({ file: formatProblemFile(path.join(mockDir, sub.name), repoRoot), message: `Directory is not an incident listed in mock.yaml` });
      }
    }

    const labs: LoadedLab[] = [];
    mock.incidents.forEach((incident, i) => {
      const res = validateLab(path.join(mockDir, incident.lab), { repoRoot, incident: true });
      problems.push(...res.problems);
      if (!res.lab) return;
      const labFile = formatProblemFile(path.join(res.lab.dir, 'lab.yaml'), repoRoot);
      const issues = incidentIssues(i + 1, res.lab);
      problems.push(...issues.map((issue) => ({ file: labFile, field: issue.path, message: issue.message })));
      if (issues.length === 0) labs.push(res.lab);
    });
    if (labs.length !== mock.incidents.length) continue;
    const overlaps = overlappingIncidents(labs);
    problems.push(...overlaps.map((o) => ({ file: mockFile, field: o.path, message: o.message })));
    if (overlaps.length === 0) mocks.push({ ...mock, dir: mockDir, labs });
  }
  return { mocks, problems };
}

/** Loads all labs under `rootDir`, throwing `LabValidationError` on any problem. */
export function loadAllLabs(rootDir: string): LoadedLab[] {
  const result = validateLabs(rootDir);
  if (result.problems.length > 0) {
    throw new LabValidationError(
      `Validation failed with ${result.problems.length} problem(s) while loading labs from "${rootDir}"`,
      result.problems,
    );
  }
  return result.labs;
}

export function defaultLabsDir(): string {
  const envDir = process.env.NET_DOJO_LABS_DIR;
  if (envDir !== undefined && envDir.trim() !== '') {
    return path.resolve(envDir);
  }
  return path.join(findRepoRoot(), 'labs');
}

let cachedLabs: LoadedLab[] | undefined;
let cachedMocks: LoadedMock[] = [];
let cachedLoadError: LabValidationError | undefined;
let cachedRoot: string | undefined;

export function isLabCacheInitialized(): boolean {
  return cachedLabs !== undefined || cachedLoadError !== undefined;
}

export function getLabLoadError(): LabValidationError | undefined {
  return cachedLoadError;
}

/**
 * Initializes the lab catalog cache once from `rootDir` (or the default labs directory).
 * On validation failure, records the error without throwing so the API can log and keep serving.
 */
export function initLabCatalog(rootDir?: string): { labs: LoadedLab[]; error?: LabValidationError } {
  const target = path.resolve(rootDir ?? defaultLabsDir());
  const result = validateLabs(target);
  cachedRoot = target;
  if (result.problems.length > 0) {
    const error = new LabValidationError(
      `Validation failed with ${result.problems.length} problem(s) while loading labs from "${target}"`,
      result.problems,
    );
    cachedLabs = [];
    cachedMocks = [];
    cachedLoadError = error;
    return { labs: [], error };
  }
  cachedLabs = result.labs;
  cachedMocks = result.mocks;
  cachedLoadError = undefined;
  return { labs: result.labs };
}

/** Returns cached labs, loading once on first access. */
export function getLoadedLabs(rootDir?: string): LoadedLab[] {
  if (rootDir === undefined || path.resolve(rootDir) === cachedRoot) {
    if (cachedLoadError) throw cachedLoadError;
    if (cachedLabs !== undefined) return cachedLabs;
  }
  return reloadLabs(rootDir);
}

/** Cached mocks, loading the catalog once on first access. */
export function getLoadedMocks(rootDir?: string): LoadedMock[] {
  getLoadedLabs(rootDir);
  return cachedMocks;
}

/** Reloads the lab cache from `rootDir` (or the default labs directory). */
export function reloadLabs(rootDir?: string): LoadedLab[] {
  const res = initLabCatalog(rootDir);
  if (res.error) throw res.error;
  return res.labs;
}

/** Clears the in-memory lab cache (for tests). */
export function clearLabCache(): void {
  cachedLabs = undefined;
  cachedMocks = [];
  cachedLoadError = undefined;
  cachedRoot = undefined;
}
