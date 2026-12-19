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
  getCurrentPlatform,
  resolveTool,
  validateToolName,
  validateVersion,
  verifyInstalledBinary,
} from './resolver.js';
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
const DEFAULT_OVERALL_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

class NonRetryableDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableDownloadError';
  }
}

export interface InstallToolOptions {
  tool: string;
  version: string;
  platform?: Platform;
  lock?: ToolsLock;
  stallTimeoutMs?: number;
  overallTimeoutMs?: number;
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

function assertSafeBinDir(targetBinDir: string): void {
  const existingStat = fs.lstatSync(targetBinDir, { throwIfNoEntry: false, bigint: true });
  if (!existingStat) {
    return;
  }
  if (existingStat.isSymbolicLink()) {
    throw new Error('Tools bin directory is a symbolic link; refusing to use it.');
  }
  if (!existingStat.isDirectory()) {
    throw new Error('Tools bin directory is not a directory.');
  }
  if (typeof process.getuid === 'function' && existingStat.uid !== BigInt(process.getuid())) {
    throw new Error('Tools bin directory is not owned by the current user.');
  }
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
  markerPath: string,
  overallDeadlineMs: number
): Promise<InstallToolResult> {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const targetBinDir = effectiveBinDir();
  const rand = crypto.randomBytes(6).toString('hex');
  const tempDownloadPath = path.join(
    targetBinDir,
    `.tmp-${options.tool}-${options.version}-download-${rand}`
  );
  const tempMarkerPath = path.join(
    targetBinDir,
    `.tmp-${options.tool}-${options.version}-marker-${rand}`
  );

  const stallTimeoutMs = options.stallTimeoutMs ?? 60_000;
  const remainingOverallMs = overallDeadlineMs - Date.now();
  if (remainingOverallMs <= 0) {
    throw new NonRetryableDownloadError(
      `Download of ${options.tool} exceeded overall timeout deadline`
    );
  }
  const stallController = new AbortController();
  const overallSignal = AbortSignal.timeout(remainingOverallMs);
  const combinedSignal = AbortSignal.any([stallController.signal, overallSignal]);
  let stallTimer: NodeJS.Timeout | undefined;

  const resetStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stallController.abort(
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
        throw new NonRetryableDownloadError(
          `Insecure download URL: "${currentUrl}". Must use https.`
        );
      }

      resetStallTimer();
      const response = await fetchFn(currentUrl, {
        signal: combinedSignal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'net-dojo/0.1.0 (Linux x86_64)',
        },
      });
      resetStallTimer();

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        redirectHops++;
        if (redirectHops > MAX_REDIRECTS) {
          throw new NonRetryableDownloadError(
            `Too many redirects: exceeded limit of ${MAX_REDIRECTS} hops downloading ${options.tool}`
          );
        }
        const location = response.headers.get('location');
        if (!location) {
          throw new NonRetryableDownloadError(
            `Redirect HTTP ${response.status} missing Location header`
          );
        }
        const nextUrl = new URL(location, currentUrl).toString();
        const nextParsed = new URL(nextUrl);
        if (nextParsed.protocol !== 'https:') {
          throw new NonRetryableDownloadError(
            `Insecure redirect to non-https URL: "${nextUrl}"`
          );
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!response.ok) {
        const msg = `Failed to download ${options.tool} from ${currentUrl}: HTTP ${response.status} ${response.statusText}`;
        if (
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429
        ) {
          throw new NonRetryableDownloadError(msg);
        }
        throw new Error(msg);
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

    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = parseInt(contentLengthHeader, 10);
      if (!Number.isNaN(contentLength) && contentLength > MAX_DOWNLOAD_SIZE_BYTES) {
        throw new NonRetryableDownloadError(
          `Download of ${options.tool} exceeds 200 MB limit (${contentLength} bytes)`
        );
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const reader = res.body.getReader();

    try {
      while (true) {
        resetStallTimer();
        const { done, value } = await readChunkWithSignal(reader, combinedSignal);
        if (done || !value) break;
        resetStallTimer();
        totalBytes += value.length;
        if (totalBytes > MAX_DOWNLOAD_SIZE_BYTES) {
          throw new NonRetryableDownloadError(
            `Download of ${options.tool} exceeds 200 MB limit`
          );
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

    await fs.promises.writeFile(tempDownloadPath, downloadBuffer, { mode: 0o755, flag: 'wx' });
    fs.renameSync(tempDownloadPath, targetPath);

    const markerContent = Buffer.from(
      JSON.stringify({ sha256: entry.sha256, size: downloadBuffer.length }, null, 2) + '\n',
      'utf8'
    );
    await fs.promises.writeFile(tempMarkerPath, markerContent, { mode: 0o644, flag: 'wx' });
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
    for (const p of [tempDownloadPath, tempMarkerPath]) {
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

  const targetBinDir = effectiveBinDir();
  assertSafeBinDir(targetBinDir);
  fs.mkdirSync(targetBinDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(targetBinDir, 0o700);

  cleanupTempFiles(targetBinDir);

  const targetPath = path.join(targetBinDir, `${options.tool}-${options.version}`);
  const markerPath = `${targetPath}.verified`;
  const label = `Tool "${options.tool}" version "${options.version}"`;

  // Idempotent: reuse only when full binary verification (including sha256) passes
  if (fs.existsSync(targetPath) && fs.existsSync(markerPath)) {
    try {
      verifyInstalledBinary(targetPath, markerPath, label, entry);
      return {
        tool: options.tool,
        version: options.version,
        path: targetPath,
        downloaded: false,
      };
    } catch {
      // On verification failure, proceed to reinstall and repair
    }
  }

  const overallDeadlineMs = Date.now() + (options.overallTimeoutMs ?? DEFAULT_OVERALL_TIMEOUT_MS);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await downloadAndVerify(options, entry, targetPath, markerPath, overallDeadlineMs);
    } catch (err) {
      lastError = err;
      if (err instanceof ToolChecksumMismatchError || err instanceof NonRetryableDownloadError) {
        throw err;
      }
      if (Date.now() >= overallDeadlineMs) {
        throw new Error(
          `Download of ${options.tool} exceeded overall timeout deadline`,
          { cause: err }
        );
      }
      if (attempt < 3) {
        const remainingMs = overallDeadlineMs - Date.now();
        if (remainingMs <= 0) {
          throw new Error(
            `Download of ${options.tool} exceeded overall timeout deadline`,
            { cause: err }
          );
        }
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * attempt, remainingMs)));
      }
    }
  }

  throw lastError;
}

export async function installAllTools(options: {
  lock?: ToolsLock;
  platform?: Platform;
  stallTimeoutMs?: number;
  overallTimeoutMs?: number;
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
        overallTimeoutMs: options.overallTimeoutMs,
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
