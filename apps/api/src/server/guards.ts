import { GUARD_ERROR_CODES } from './errors.js';

export const VITE_DEV_ORIGINS = [
  'http://127.0.0.1:5273',
  'http://localhost:5273',
] as const;

export const ALLOWED_DEV_ORIGINS = VITE_DEV_ORIGINS;

export function isAllowedHost(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader || typeof hostHeader !== 'string') {
    return false;
  }
  const normalized = hostHeader.trim().toLowerCase();
  const allowed = new Set([
    '127.0.0.1',
    'localhost',
    `127.0.0.1:${port}`,
    `localhost:${port}`,
  ]);
  return allowed.has(normalized);
}

/**
 * Decides once, at server start, whether the Vite dev server origins are accepted (L-dev).
 * NODE_ENV=production always refuses them, whatever NET_DOJO_ALLOW_DEV_ORIGINS says: the
 * variable can only switch dev origins off or on outside production. Outside production,
 * NET_DOJO_ALLOW_DEV_ORIGINS=1|true or 0|false wins; otherwise dev origins are accepted.
 */
export function resolveAllowDevOrigins(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NODE_ENV?.trim().toLowerCase() === 'production') return false;
  const explicit = env.NET_DOJO_ALLOW_DEV_ORIGINS?.trim().toLowerCase();
  if (explicit === '1' || explicit === 'true') return true;
  if (explicit === '0' || explicit === 'false') return false;
  return true;
}

export function isAllowedOrigin(
  originHeader: string | undefined,
  port: number,
  allowDevOrigins: boolean,
): boolean {
  if (originHeader === undefined) {
    // If no Origin header is present, caller checks if allowed (e.g. non-browser client)
    return true;
  }
  if (typeof originHeader !== 'string' || originHeader.trim() === '') {
    // An Origin header that is present but empty or invalid is refused (L8c)
    return false;
  }
  const normalized = originHeader.trim().toLowerCase();
  const allowedOrigins = new Set<string>([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    ...(allowDevOrigins ? ALLOWED_DEV_ORIGINS : []),
  ]);
  return allowedOrigins.has(normalized);
}

/**
 * F2/F3: On guarded routes, Sec-Fetch-Site is only allowed if it is same-origin or none.
 * Any other value (same-site, cross-site) is rejected.
 * When absent (undefined), returns true (caller checks Origin).
 */
export function isAllowedSecFetchSite(secFetchSiteHeader: string | undefined): boolean {
  if (!secFetchSiteHeader || typeof secFetchSiteHeader !== 'string') {
    return true;
  }
  const normalized = secFetchSiteHeader.trim().toLowerCase();
  return normalized === 'same-origin' || normalized === 'none';
}

/**
 * F7: Content-Type check parses the media type before semicolon,
 * trims and lowercases, and requires exactly application/json.
 */
export function isAllowedContentType(
  contentTypeHeader: string | undefined,
  hasBody: boolean,
): boolean {
  if (contentTypeHeader && typeof contentTypeHeader === 'string') {
    const parts = contentTypeHeader.split(';');
    const mediaType = (parts[0] ?? '').trim().toLowerCase();
    return mediaType === 'application/json';
  }
  // If no content-type is provided: allowed ONLY if there is no body
  return !hasBody;
}

export function requestHasBody(headers: Record<string, string | string[] | undefined>): boolean {
  const contentLength = headers['content-length'];
  if (contentLength) {
    const len = typeof contentLength === 'string' ? parseInt(contentLength, 10) : 0;
    if (!isNaN(len) && len > 0) {
      return true;
    }
  }
  const transferEncoding = headers['transfer-encoding'];
  if (transferEncoding) {
    return true;
  }
  return false;
}

export interface UpgradeGuardOptions {
  hostHeader: string | undefined;
  originHeader: string | undefined;
  secFetchSiteHeader: string | undefined;
  port: number;
  /** Whether the Vite dev origins are accepted (see resolveAllowDevOrigins). */
  allowDevOrigins: boolean;
  hasToken: boolean;
}

export type UpgradeGuardResult =
  | { ok: true }
  | { ok: false; statusCode: number; code: string; message: string };

/**
 * Guard check for WebSocket upgrade requests.
 * Runs exact same checks as HTTP mutating routes:
 * 1. Host header check
 * 2. Sec-Fetch-Site (if present, must be same-origin or none)
 * 3. Origin header (if present, must be allowed host/dev origin)
 * 4. If neither Origin nor Sec-Fetch-Site are present: only allowed if session token is provided.
 */
export function verifyUpgradeGuards(options: UpgradeGuardOptions): UpgradeGuardResult {
  const { hostHeader, originHeader, secFetchSiteHeader, port, allowDevOrigins, hasToken } =
    options;

  if (!isAllowedHost(hostHeader, port)) {
    return {
      ok: false,
      statusCode: 403,
      code: GUARD_ERROR_CODES.FORBIDDEN_HOST,
      message: 'Forbidden: invalid Host header',
    };
  }

  if (secFetchSiteHeader && typeof secFetchSiteHeader === 'string') {
    if (!isAllowedSecFetchSite(secFetchSiteHeader)) {
      return {
        ok: false,
        statusCode: 403,
        code: GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE,
        message: 'Forbidden: cross-site request rejected',
      };
    }
  }

  if (originHeader !== undefined) {
    if (!isAllowedOrigin(originHeader, port, allowDevOrigins)) {
      return {
        ok: false,
        statusCode: 403,
        code: GUARD_ERROR_CODES.FORBIDDEN_ORIGIN,
        message: 'Forbidden: origin not allowed',
      };
    }
  }

  const hasOrigin = originHeader !== undefined;
  const hasSecFetchSite = Boolean(secFetchSiteHeader && typeof secFetchSiteHeader === 'string');
  if (!hasOrigin && !hasSecFetchSite && !hasToken) {
    return {
      ok: false,
      statusCode: 403,
      code: GUARD_ERROR_CODES.FORBIDDEN_ORIGIN,
      message: 'Forbidden: origin not allowed',
    };
  }

  return { ok: true };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

const TERMINAL_PATH_REGEX = /\/api\/terminal(?:\/|$)/i;

/**
 * Returns true if the URL path targets /api/terminal/* (including extra slashes or percent-encoding).
 */
export function isTerminalPath(url: string | undefined): boolean {
  if (!url || typeof url !== 'string') {
    return false;
  }
  const qIndex = url.indexOf('?');
  const pathPart = qIndex === -1 ? url : url.slice(0, qIndex);
  return TERMINAL_PATH_REGEX.test(pathPart) || TERMINAL_PATH_REGEX.test(safeDecode(pathPart));
}

/**
 * Removes the session token from URLs before they reach logs or error messages.
 * - Any path that contains /api/terminal/ (also with extra slashes or percent
 *   encoding) loses its whole query string (L5).
 * - Other paths keep their query, but the value of every parameter whose decoded
 *   name is "token" (any case, any percent encoding) is replaced by [REDACTED].
 */
export function scrubUrl(url: string | undefined): string {
  if (!url || typeof url !== 'string') {
    return '';
  }
  const qIndex = url.indexOf('?');
  const pathPart = qIndex === -1 ? url : url.slice(0, qIndex);
  if (qIndex === -1) {
    return url;
  }
  if (TERMINAL_PATH_REGEX.test(pathPart) || TERMINAL_PATH_REGEX.test(safeDecode(pathPart))) {
    return pathPart;
  }
  const query = url.slice(qIndex + 1);
  const scrubbed = query
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      const rawName = eq === -1 ? pair : pair.slice(0, eq);
      if (safeDecode(rawName).trim().toLowerCase() !== 'token') {
        return pair;
      }
      return `${rawName}=[REDACTED]`;
    })
    .join('&');
  return `${pathPart}?${scrubbed}`;
}
