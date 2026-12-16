import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ProgressFile } from '@net-dojo/shared';
import type { z } from 'zod';

export const PROGRESS_FILE_VERSION = 1;

/** A progress file over this size is not ours: it is treated as corrupt and never read. */
export const MAX_PROGRESS_FILE_BYTES = 5 * 1024 * 1024;

export type LoadedProgress =
  | { kind: 'ok'; data: ProgressFile }
  | { kind: 'absent' }
  /** The content is unusable (bad JSON, wrong shape, not a regular file, too large, a symlink): move it aside. */
  | { kind: 'corrupt'; reason: string }
  /** The content may be fine but we cannot use it now (transient error, newer version): keep it, do not write. */
  | { kind: 'unreadable'; reason: string; newerVersion: boolean };

function corruptShape(error: z.ZodError): LoadedProgress {
  const issue = error.issues[0];
  return {
    kind: 'corrupt',
    reason: `unexpected content at ${issue?.path.join('.') || '(root)'}: ${issue?.message}`,
  };
}

/**
 * Reads progress.json without following a symlink and without blocking on a FIFO (O_NONBLOCK, then fstat).
 * Only a missing file is `absent`. A transient error such as EACCES, EIO, EMFILE or ENFILE, and a file
 * written by a newer version, are `unreadable`: the caller must leave the file alone.
 */
export function readProgressFile(file: string): LoadedProgress {
  let text: string;
  try {
    const fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0),
    );
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return { kind: 'corrupt', reason: 'not a regular file' };
      if (st.size > MAX_PROGRESS_FILE_BYTES) {
        return { kind: 'corrupt', reason: `larger than ${MAX_PROGRESS_FILE_BYTES} bytes` };
      }
      text = fs.readFileSync(fd, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    const reason = err instanceof Error ? err.message : String(err);
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'absent' };
    if (code === 'ELOOP' || code === 'EISDIR') return { kind: 'corrupt', reason };
    return { kind: 'unreadable', reason, newerVersion: false };
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return {
      kind: 'corrupt',
      reason: `not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const version =
    typeof json === 'object' && json !== null ? (json as { version?: unknown }).version : undefined;
  if (typeof version === 'number' && version > PROGRESS_FILE_VERSION) {
    return {
      kind: 'unreadable',
      reason: `written by a newer version (file version ${version}, this app reads up to ${PROGRESS_FILE_VERSION})`,
      newerVersion: true,
    };
  }

  const parsed = ProgressFile.safeParse(json);
  if (!parsed.success) return corruptShape(parsed.error);
  return { kind: 'ok', data: parsed.data };
}

/**
 * Moves a file that cannot be used to `<file>.corrupt-<time>` in the same directory.
 * Returns the new path, or throws when the rename fails.
 */
export function moveAsideCorrupt(file: string, now: Date = new Date()): string {
  const aside = `${file}.corrupt-${now.toISOString().replace(/[:.]/g, '-')}`;
  fs.renameSync(file, aside);
  return aside;
}

function tmpPattern(file: string): RegExp {
  const base = path.basename(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${base}\\.(\\d+)\\.[0-9a-f]{8}\\.tmp$`);
}

/**
 * Removes `<file>.<pid>.<8 hex>.tmp` leftovers of a crashed write, unless that process is still alive.
 * Never touches any other name. Failures are ignored.
 */
export function removeStaleTempFiles(file: string): void {
  const pattern = tmpPattern(file);
  const dir = path.dirname(file);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const m = pattern.exec(name);
    if (!m) continue;
    const pid = Number(m[1]);
    try {
      process.kill(pid, 0);
      continue; // alive: maybe a write in flight
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EPERM') continue;
    }
    try {
      fs.rmSync(path.join(dir, name), { force: true });
    } catch {
      // harmless leftover
    }
  }
}

/**
 * Atomic write: exclusive temp file with O_NOFOLLOW in the same directory, fsync, then rename.
 * The temp file is removed on failure.
 */
export function writeProgressFileAtomic(file: string, data: ProgressFile): void {
  writeJsonFileAtomic(file, data);
}

/** Same atomic write for any JSON document of the app (`exam-session.json`). */
export function writeJsonFileAtomic(file: string, data: unknown): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(
    dir,
    `${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`,
  );
  const flags =
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);
  try {
    const fd = fs.openSync(tmp, flags, 0o600);
    try {
      fs.writeFileSync(fd, `${JSON.stringify(data, null, 2)}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}
