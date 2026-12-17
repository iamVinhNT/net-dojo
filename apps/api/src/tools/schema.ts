import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs';
import { findRepoRoot } from '../config/paths.js';
import { getTestToolsLock } from './test-seam.js';

const SHA256_REGEX = /^[0-9a-f]{64}$/;
const OFFICIAL_HOSTS = new Set(['github.com', 'dl.k8s.io']);

export const Platform = z.enum(['linux-amd64', 'linux-arm64']);
export type Platform = z.infer<typeof Platform>;

function isValidOfficialUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (parsed.port !== '') {
      return false;
    }
    if (parsed.hash !== '') {
      return false;
    }
    return OFFICIAL_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

const BinaryPlatformEntry = z.strictObject({
  url: z
    .string()
    .url()
    .refine(isValidOfficialUrl, {
      message:
        'Download URL must use https, have no credentials, port or fragment, and be hosted on an official host (github.com, dl.k8s.io)',
    }),
  sha256: z
    .string()
    .regex(SHA256_REGEX, 'sha256 must be exactly 64 lowercase hexadecimal characters'),
  kind: z.literal('binary'),
});

const TarGzPlatformEntry = z.strictObject({
  url: z
    .string()
    .url()
    .refine(isValidOfficialUrl, {
      message:
        'Download URL must use https, have no credentials, port or fragment, and be hosted on an official host (github.com, dl.k8s.io)',
    }),
  sha256: z
    .string()
    .regex(SHA256_REGEX, 'sha256 must be exactly 64 lowercase hexadecimal characters'),
  kind: z.literal('tar.gz'),
  member: z.string().min(1, 'Member path inside tar.gz must be specified'),
  memberSha256: z
    .string()
    .regex(SHA256_REGEX, 'memberSha256 must be exactly 64 lowercase hexadecimal characters')
    .optional(),
});

export const PlatformEntry = z.discriminatedUnion('kind', [
  BinaryPlatformEntry,
  TarGzPlatformEntry,
]);
export type PlatformEntry = z.infer<typeof PlatformEntry>;

export const ToolVersionConfig = z.strictObject({
  platforms: z.strictObject({
    'linux-amd64': PlatformEntry.optional(),
    'linux-arm64': PlatformEntry.optional(),
  }),
});
export type ToolVersionConfig = z.infer<typeof ToolVersionConfig>;

export const ToolsLockSchema = z.strictObject({
  tools: z.record(z.string(), z.record(z.string(), ToolVersionConfig)),
});
export type ToolsLock = z.infer<typeof ToolsLockSchema>;

export function loadToolsLock(lockFilePath?: string): ToolsLock {
  if (!lockFilePath) {
    const testLock = getTestToolsLock();
    if (testLock) {
      return testLock;
    }
  }
  const file = lockFilePath ?? path.join(findRepoRoot(), 'versions', 'tools.lock.json');
  if (!fs.existsSync(file)) {
    throw new Error(`Lock file not found: ${file}`);
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return ToolsLockSchema.parse(raw);
}
