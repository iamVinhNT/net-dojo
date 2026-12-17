import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ReadableStreamDefaultReader } from 'node:stream/web';
import { binDir } from '../config/paths.js';
import {
  ToolsLockSchema,
  type Platform,
  type PlatformEntry,
  type ToolsLock,
  loadToolsLock,
} from './schema.js';
import {
  ToolChecksumMismatchError,
  expectedInstalledSha256,
  getCurrentPlatform,
  resolveTool,
  validateToolName,
  validateVersion,
} from './resolver.js';
import { extractTarGzMember } from './tar.js';
import { getTestDataDir } from './test-seam.js';

export { loadToolsLock } from './schema.js';

function effectiveBinDir(): string {
  const custom = getTestDataDir();
  if (custom) {
    return path.join(custom, 'bin');
  }
  return binDir();
}

const MAX_DOWNLOAD_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB
const MAX_REDIRECTS = 5;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export interface InstallToolOptions {
  tool: string;
  version: string;
  platform?: Platform;
  lock?: ToolsLock;
  stallTimeoutMs?: number;
  fetch?: typeof fetch;
  onProgress?: (message: string) => void;
}

export interface InstallToolResult {
  tool: string;
  version: string;
  path: string;
  downloaded: boolean;
}

/**
 * Deletes leftover temporary files (starting with .tmp-) from earlier
 * interrupted runs that are older than 15 minutes.
 */
export function cleanupTempFiles(directory: string): void {
  if (!fs.existsSync(directory)) return;
  const now = Date.now();
  try {
    const entries = fs.readdirSync(directory);
    for (const name of entries) {
      if (name.startsWith('.tmp-')) {
        const fullPath = path.join(directory, name);
        try {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs > FIFTEEN_MINUTES_MS) {
            fs.rmSync(fullPath, { recursive: true, force: true });
          }
        } catch {
          // ignore cleanup errors for locked/busy files
        }
      }
    }
  } catch {
    // ignore readdir errors
  }
}

function writeTempFile(filePath: string, buffer: Buffer, mode: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = fs.createWriteStream(filePath, { mode });
    let settled = false;

    const onError = (err: unknown) => {
      if (settled) return;
      settled = true;
      stream.destroy();
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // ignore
      }
      reject(err);
    };

    stream.on('error', onError);
    stream.end(buffer, () => {
      settled = true;
      resolve();
    });
  });
}

function readChunkWithSignal<T>(
  reader: ReadableStreamDefaultReader<T>,
  signal: AbortSignal
): Promise<ReadableStreamReadResult<T>> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error('Aborted'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reader.cancel().catch(() => {});
      reject(signal.reason ?? new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    reader.read().then(
      (result) => {
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function downloadAndVerify(
  options: InstallToolOptions,
  entry: PlatformEntry,
  targetPath: string,
  markerPath: string
): Promise<InstallToolResult> {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const targetBinDir = effectiveBinDir();
  const rand = crypto.randomBytes(6).toString('hex');
  const tempDownloadPath = path.join(
    targetBinDir,
    `.tmp-${options.tool}-${options.version}-download-${rand}`
  );
  const tempMemberPath = path.join(
    targetBinDir,
    `.tmp-${options.tool}-${options.version}-member-${rand}`
  );
  const tempMarkerPath = path.join(
    targetBinDir,
    `.tmp-${options.tool}-${options.version}-marker-${rand}`
  );

  const stallTimeoutMs = options.stallTimeoutMs ?? 60_000;
  const abortController = new AbortController();
  let stallTimer: NodeJS.Timeout | undefined;

  const resetStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      abortController.abort(
        new Error(`Download stalled: no bytes received for ${stallTimeoutMs}ms`)
      );
    }, stallTimeoutMs);
  };

  try {
    let currentUrl = entry.url;
    let redirectHops = 0;
    let res: Response | undefined;

    while (true) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== 'https:') {
        throw new Error(`Insecure download URL: "${currentUrl}". Must use https.`);
      }

      resetStallTimer();
      const response = await fetchFn(currentUrl, {
        signal: abortController.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'net-dojo/0.1.0 (Linux x86_64)',
        },
      });
      resetStallTimer();

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        redirectHops++;
        if (redirectHops > MAX_REDIRECTS) {
          throw new Error(
            `Too many redirects: exceeded limit of ${MAX_REDIRECTS} hops downloading ${options.tool}`
          );
        }
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`Redirect HTTP ${response.status} missing Location header`);
        }
        const nextUrl = new URL(location, currentUrl).toString();
        const nextParsed = new URL(nextUrl);
        if (nextParsed.protocol !== 'https:') {
          throw new Error(`Insecure redirect to non-https URL: "${nextUrl}"`);
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!response.ok) {
        throw new Error(
          `Failed to download ${options.tool} from ${currentUrl}: HTTP ${response.status} ${response.statusText}`
        );
      }
      if (!response.body) {
        throw new Error(`Empty response body from ${currentUrl}`);
      }

      res = response;
      break;
    }

    if (!res || !res.body) {
      throw new Error(`Empty response body from ${currentUrl}`);
    }

    // Content-Length check
    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = parseInt(contentLengthHeader, 10);
      if (!Number.isNaN(contentLength) && contentLength > MAX_DOWNLOAD_SIZE_BYTES) {
        throw new Error(
          `Download of ${options.tool} exceeds 200 MB limit (${contentLength} bytes)`
        );
      }
    }

    // Collect chunks in memory
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const reader = res.body.getReader();

    try {
      while (true) {
        resetStallTimer();
        const { done, value } = await readChunkWithSignal(reader, abortController.signal);
        if (done || !value) break;
        resetStallTimer();
        totalBytes += value.length;
        if (totalBytes > MAX_DOWNLOAD_SIZE_BYTES) {
          throw new Error(`Download of ${options.tool} exceeds 200 MB limit`);
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      if (stallTimer) {
        clearTimeout(stallTimer);
      }
    }

    const downloadBuffer = Buffer.concat(chunks, totalBytes);

    // Hash in-memory bytes and verify against expected sha256 before writing anything to disk
    const actualSha256 = crypto.createHash('sha256').update(downloadBuffer).digest('hex');
    if (actualSha256 !== entry.sha256) {
      throw new ToolChecksumMismatchError(
        `Checksum mismatch for ${options.tool} ${options.version}: expected ${entry.sha256}, got ${actualSha256}`
      );
    }

    let installedSize = 0;
    if (entry.kind === 'binary') {
      installedSize = downloadBuffer.length;
      await writeTempFile(tempDownloadPath, downloadBuffer, 0o755);
      fs.renameSync(tempDownloadPath, targetPath);
    } else {
      const expectedMemberSha256 = expectedInstalledSha256(options.tool, options.version, entry);
      const memberBuf = extractTarGzMember(downloadBuffer, entry.member);
      const actualMemberSha256 = crypto.createHash('sha256').update(memberBuf).digest('hex');
      if (actualMemberSha256 !== expectedMemberSha256) {
        throw new ToolChecksumMismatchError(
          `Checksum mismatch for ${options.tool} ${options.version} member "${entry.member}": expected ${expectedMemberSha256}, got ${actualMemberSha256}`
        );
      }
      installedSize = memberBuf.length;
      await writeTempFile(tempMemberPath, memberBuf, 0o755);
      fs.renameSync(tempMemberPath, targetPath);
    }

    const markerContent = Buffer.from(
      JSON.stringify({ sha256: entry.sha256, size: installedSize }, null, 2) + '\n',
      'utf8'
    );
    await writeTempFile(tempMarkerPath, markerContent, 0o644);
    fs.renameSync(tempMarkerPath, markerPath);

    return {
      tool: options.tool,
      version: options.version,
      path: targetPath,
      downloaded: true,
    };
  } catch (err) {
    if (stallTimer) {
      clearTimeout(stallTimer);
    }
    for (const p of [tempDownloadPath, tempMemberPath, tempMarkerPath]) {
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore cleanup error
        }
      }
    }
    throw err;
  }
}

export async function installTool(options: InstallToolOptions): Promise<InstallToolResult> {
  validateToolName(options.tool);
  validateVersion(options.version);

  const rawLock = options.lock ?? loadToolsLock();
  const lock = ToolsLockSchema.parse(rawLock);
  const platform = options.platform ?? getCurrentPlatform();
  const entry: PlatformEntry = resolveTool(options.tool, options.version, platform, lock);
  // Fail fast, before any download: a tar.gz entry must pin its member hash (memberSha256).
  expectedInstalledSha256(options.tool, options.version, entry);

  const targetBinDir = effectiveBinDir();
  fs.mkdirSync(targetBinDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(targetBinDir, 0o700);
  } catch {
    // ignore
  }

  cleanupTempFiles(targetBinDir);

  const targetPath = path.join(targetBinDir, `${options.tool}-${options.version}`);
  const markerPath = `${targetPath}.verified`;

  // Idempotent: valid only if binary is a regular file (not symlink), size > 0,
  // and marker is valid JSON matching the file size and lock sha256
  if (fs.existsSync(targetPath) && fs.existsSync(markerPath)) {
    try {
      const lstat = fs.lstatSync(targetPath);
      if (!lstat.isSymbolicLink() && lstat.isFile() && lstat.size > 0) {
        const markerRaw = fs.readFileSync(markerPath, 'utf8');
        const marker = JSON.parse(markerRaw);
        if (
          marker &&
          typeof marker === 'object' &&
          marker.size === lstat.size &&
          marker.sha256 === entry.sha256
        ) {
          return {
            tool: options.tool,
            version: options.version,
            path: targetPath,
            downloaded: false,
          };
        }
      }
    } catch {
      // on read/parse error, proceed to reinstall and repair
    }
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await downloadAndVerify(options, entry, targetPath, markerPath);
    } catch (err) {
      lastError = err;
      if (err instanceof ToolChecksumMismatchError) {
        throw err;
      }
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }
  }

  throw lastError;
}

export async function installAllTools(options: {
  lock?: ToolsLock;
  platform?: Platform;
  stallTimeoutMs?: number;
  fetch?: typeof fetch;
  onToolInstalled?: (result: InstallToolResult) => void;
} = {}): Promise<InstallToolResult[]> {
  const rawLock = options.lock ?? loadToolsLock();
  const lock = ToolsLockSchema.parse(rawLock);
  const platform = options.platform ?? getCurrentPlatform();
  const results: InstallToolResult[] = [];

  for (const [tool, versions] of Object.entries(lock.tools)) {
    for (const version of Object.keys(versions)) {
      const result = await installTool({
        tool,
        version,
        platform,
        lock,
        stallTimeoutMs: options.stallTimeoutMs,
        fetch: options.fetch,
      });
      if (options.onToolInstalled) {
        options.onToolInstalled(result);
      }
      results.push(result);
    }
  }

  return results;
}
