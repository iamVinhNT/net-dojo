import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { ERROR_CODES } from '@net-dojo/shared';
import { binDir } from '../config/paths.js';
import { loadToolsLock, type Platform, type PlatformEntry, type ToolsLock } from './schema.js';
import { getTestToolsLock, getTestDataDir } from './test-seam.js';

const TOOL_NAME_REGEX = /^[a-z][a-z0-9-]{0,31}$/;
const VERSION_REGEX = /^v[0-9]+\.[0-9]+\.[0-9]+$/;

export class ToolChecksumMismatchError extends Error {
  readonly code = ERROR_CODES.TOOL_CHECKSUM_MISMATCH;
  readonly statusCode = 500;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ToolChecksumMismatchError';
  }
}

/**
 * Cache of verified binary hashes keyed by path, size, ctime (ns), mtime (ns) and inode,
 * all taken from fstat of the descriptor the bytes are hashed from, so the key always
 * describes the bytes that were hashed. It avoids re-hashing large binaries on every call.
 */
const binaryHashCache = new Map<string, string>();

export function clearBinaryHashCacheForTesting(): void {
  binaryHashCache.clear();
}

function effectiveBinDir(): string {
  const custom = getTestDataDir();
  if (custom) {
    return path.join(custom, 'bin');
  }
  return binDir();
}

export function validateToolName(tool: string): void {
  if (!TOOL_NAME_REGEX.test(tool)) {
    throw new Error(
      `Invalid tool name: "${tool}". Tool name must match ^[a-z][a-z0-9-]{0,31}$ (1-32 lowercase letters, digits, hyphens, starting with a letter).`
    );
  }
}

export function validateVersion(version: string): void {
  if (!VERSION_REGEX.test(version)) {
    throw new Error(
      `Invalid version: "${version}". Version must match ^v[0-9]+\\.[0-9]+\\.[0-9]+$ (v prefix followed by major.minor.patch digits).`
    );
  }
}

export function getCurrentPlatform(): Platform {
  const p = process.platform;
  const a = process.arch;
  if (p === 'linux' && a === 'x64') {
    return 'linux-amd64';
  }
  if (p === 'linux' && a === 'arm64') {
    return 'linux-arm64';
  }
  throw new Error(`Unsupported host platform: ${p}-${a}. Only linux-amd64 (and linux-arm64) supported.`);
}

/**
 * The sha256 the installed file must have, taken from the lock entry only:
 * the member hash (memberSha256) for a tar.gz entry, the download hash (sha256) for a binary.
 * A tar.gz entry without memberSha256 fails closed.
 */
export function expectedInstalledSha256(tool: string, version: string, entry: PlatformEntry): string {
  if (entry.kind === 'tar.gz') {
    if (!entry.memberSha256) {
      throw new Error(
        `Tool "${tool}" version "${version}" is a tar.gz entry without memberSha256 in the lock file; refusing to trust it. Add memberSha256 to versions/tools.lock.json.`
      );
    }
    return entry.memberSha256;
  }
  return entry.sha256;
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 8)}...`;
}

function hashFromDescriptor(fd: number): string {
  const hasher = crypto.createHash('sha256');
  const buffer = Buffer.alloc(1024 * 1024);
  let position = 0;
  for (;;) {
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, position);
    if (bytesRead <= 0) break;
    hasher.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return hasher.digest('hex');
}

/**
 * True only when the tool binary is truly absent (nothing at its path, or no bin directory).
 */
export function toolBinaryAbsent(tool: string, version: string): boolean {
  validateToolName(tool);
  validateVersion(version);
  return !fs.lstatSync(path.join(effectiveBinDir(), `${tool}-${version}`), { throwIfNoEntry: false });
}

/**
 * Returns the absolute path to the pinned tool binary, or throws if missing or invalid.
 * NEVER checks PATH or runs `which`.
 */
export function toolPath(tool: string, version: string): string {
  validateToolName(tool);
  validateVersion(version);
  const label = `Tool "${tool}" version "${version}"`;
  const fix = 'Run installTool() to install.';

  const targetBinDir = effectiveBinDir();
  let binDirStat: fs.BigIntStats;
  try {
    binDirStat = fs.lstatSync(targetBinDir, { bigint: true });
  } catch {
    throw new Error(`${label} is not installed: the tools bin directory is missing. ${fix}`);
  }

  if (binDirStat.isSymbolicLink()) {
    throw new Error(`${label}: the tools bin directory is a symbolic link; it must be a real directory. ${fix}`);
  }
  if (!binDirStat.isDirectory()) {
    throw new Error(`${label}: the tools bin directory is not a directory. ${fix}`);
  }
  if (typeof process.getuid === 'function' && binDirStat.uid !== BigInt(process.getuid())) {
    throw new Error(`${label}: the tools bin directory is not owned by the current user. ${fix}`);
  }
  if ((binDirStat.mode & 0o777n) !== 0o700n) {
    throw new Error(
      `${label}: the tools bin directory has insecure mode 0${(binDirStat.mode & 0o777n).toString(8)}; it must be mode 0700. ${fix}`
    );
  }

  const fullPath = path.join(targetBinDir, `${tool}-${version}`);
  const markerPath = `${fullPath}.verified`;

  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
  let fd: number;
  try {
    fd = fs.openSync(fullPath, flags);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') {
      throw new Error(`${label} is not a valid regular file (symbolic link). ${fix}`, { cause: err });
    }
    throw new Error(`${label} is not installed. ${fix}`, { cause: err });
  }

  try {
    const stat = fs.fstatSync(fd, { bigint: true });

    if (!stat.isFile() || stat.size <= 0n) {
      throw new Error(`${label} is not a valid regular file. ${fix}`);
    }
    if (stat.nlink !== 1n) {
      throw new Error(`${label} has hard links (nlink ${stat.nlink}); it must have exactly one. ${fix}`);
    }
    if (typeof process.getuid === 'function' && stat.uid !== BigInt(process.getuid())) {
      throw new Error(`${label} is not owned by the current user. ${fix}`);
    }
    if ((stat.mode & 0o022n) !== 0n) {
      throw new Error(
        `${label} is group or world writable (mode 0${(stat.mode & 0o777n).toString(8)}). ${fix}`
      );
    }

    let markerContent: string;
    try {
      markerContent = fs.readFileSync(markerPath, 'utf8');
    } catch {
      throw new Error(`${label} verification marker is missing. ${fix}`);
    }

    let marker: { sha256?: unknown; size?: unknown };
    try {
      marker = JSON.parse(markerContent) as { sha256?: unknown; size?: unknown };
    } catch {
      throw new Error(`${label} verification marker is corrupted. ${fix}`);
    }
    if (marker === null || typeof marker !== 'object') {
      throw new Error(`${label} verification marker is corrupted. ${fix}`);
    }

    if (typeof marker.size !== 'number' || !Number.isSafeInteger(marker.size) || BigInt(marker.size) !== stat.size) {
      throw new Error(`${label} size mismatch in marker. ${fix}`);
    }

    const effectiveLock = getTestToolsLock() ?? loadToolsLock();
    const entry = resolveTool(tool, version, getCurrentPlatform(), effectiveLock);

    if (typeof marker.sha256 !== 'string' || marker.sha256 !== entry.sha256) {
      throw new ToolChecksumMismatchError(
        `${label} checksum mismatch in marker (marker does not match the lock file). ${fix}`
      );
    }

    const expectedHash = expectedInstalledSha256(tool, version, entry);

    const cacheKey = `${fullPath}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}:${stat.ino}:${stat.dev}`;
    let actualHash = binaryHashCache.get(cacheKey);
    if (actualHash === undefined) {
      actualHash = hashFromDescriptor(fd);
      binaryHashCache.set(cacheKey, actualHash);
    }

    if (actualHash !== expectedHash) {
      throw new ToolChecksumMismatchError(
        `${label} checksum mismatch: expected ${shortHash(expectedHash)}, got ${shortHash(actualHash)}. ${fix}`
      );
    }

    return fullPath;
  } finally {
    fs.closeSync(fd);
  }
}

export function resolveTool(
  tool: string,
  version: string,
  platform: Platform = getCurrentPlatform(),
  lock: ToolsLock
): PlatformEntry {
  validateToolName(tool);
  validateVersion(version);
  if (!Object.hasOwn(lock.tools, tool)) {
    throw new Error(`Tool "${tool}" is not found in lockfile.`);
  }
  const toolVersions = lock.tools[tool];
  if (!toolVersions || !Object.hasOwn(toolVersions, version)) {
    throw new Error(`Version "${version}" for tool "${tool}" is not found in lockfile.`);
  }
  const versionEntry = toolVersions[version];
  if (!versionEntry || !Object.hasOwn(versionEntry.platforms, platform)) {
    throw new Error(
      `Platform "${platform}" is not supported or not configured for tool "${tool}" version "${version}".`
    );
  }
  const platformEntry = versionEntry.platforms[platform];
  if (!platformEntry) {
    throw new Error(
      `Platform "${platform}" is not supported or not configured for tool "${tool}" version "${version}".`
    );
  }
  return platformEntry;
}
