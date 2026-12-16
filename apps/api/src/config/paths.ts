import path from 'node:path';
import fs from 'node:fs';

/**
 * Walk up from the starting directory to find the monorepo root package.json
 * containing the `workspaces` field.
 */
export function findRepoRoot(startDir: string = import.meta.dirname): string {
  let current = path.resolve(startDir);
  while (true) {
    const pkgPath = path.join(current, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const content = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (content.workspaces && Array.isArray(content.workspaces)) {
          return current;
        }
      } catch {
        // ignore parse error, continue up
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      throw new Error('Could not find repository root containing package.json with workspaces');
    }
    current = parent;
  }
}

/**
 * Returns the base data directory for Net Dojo.
 * Respects NET_DOJO_DATA_DIR environment variable if set,
 * otherwise defaults to `<repo-root>/.data`.
 */
export function dataDir(): string {
  const envDir = process.env.NET_DOJO_DATA_DIR;
  if (envDir !== undefined) {
    const trimmed = envDir.trim();
    if (!path.isAbsolute(trimmed)) {
      throw new Error(`NET_DOJO_DATA_DIR must be an absolute path: "${envDir}"`);
    }
    return trimmed;
  }
  return path.join(findRepoRoot(), '.data');
}

/** Directory of pinned binaries downloaded once (ttyd). */
export function binDir(): string {
  return path.join(dataDir(), 'bin');
}

/** File holding the tag of the built sandbox image (docs/ARCHITECTURE.md "Data"). */
export function sandboxImageTagPath(): string {
  return path.join(dataDir(), 'sandbox-image.tag');
}

/** Exam session and graded results (docs/ARCHITECTURE.md "Data"). */
export function examSessionFile(): string {
  return path.join(dataDir(), 'exam-session.json');
}

/** File holding durable lab progress (docs/ARCHITECTURE.md "Data"). */
export function progressFile(): string {
  return path.join(dataDir(), 'progress.json');
}
