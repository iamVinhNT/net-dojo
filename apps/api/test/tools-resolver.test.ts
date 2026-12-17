import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { ERROR_CODES } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import {
  ToolsLockSchema,
  type ToolsLock,
  toolPath,
  toolBinaryAbsent,
  resolveTool,
  expectedInstalledSha256,
  ToolChecksumMismatchError,
  clearBinaryHashCacheForTesting,
} from '../src/tools/index.js';
import { setTestToolsLock, resetTestSeam } from '../src/tools/test-seam.js';

function sha256Of(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function toolPathWithLock(lock: ToolsLock, tool: string, version: string): string {
  setTestToolsLock(lock);
  return toolPath(tool, version);
}

describe('tools/schema and resolver', () => {
  let tmpDataDir: string;
  let tmpBinDir: string;
  let originalEnv: string | undefined;
  let originalPath: string | undefined;

  beforeEach(() => {
    clearBinaryHashCacheForTesting();
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-tools-resolver-'));
    tmpBinDir = path.join(tmpDataDir, 'bin');
    fs.mkdirSync(tmpBinDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(tmpBinDir, 0o700);

    originalEnv = process.env.NET_DOJO_DATA_DIR;
    process.env.NET_DOJO_DATA_DIR = tmpDataDir;
    originalPath = process.env.PATH;
  });

  afterEach(() => {
    resetTestSeam();
    clearBinaryHashCacheForTesting();
    if (originalEnv !== undefined) {
      process.env.NET_DOJO_DATA_DIR = originalEnv;
    } else {
      delete process.env.NET_DOJO_DATA_DIR;
    }
    if (originalPath !== undefined) {
      process.env.PATH = originalPath;
    }
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  describe('ToolsLockSchema', () => {
    it('validates the checked-in versions/tools.lock.json for kind, kubectl and ttyd', () => {
      const lockPath = path.join(findRepoRoot(), 'versions', 'tools.lock.json');
      const content = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      const result = ToolsLockSchema.safeParse(content);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(Object.keys(result.data.tools).sort()).toEqual(['kind', 'kubectl', 'ttyd']);
        expect(result.data.tools.kind?.['v0.33.0']?.platforms['linux-amd64']).toBeDefined();
        expect(result.data.tools.kubectl?.['v1.37.0']?.platforms['linux-amd64']).toBeDefined();
        expect(result.data.tools.ttyd?.['v1.7.7']?.platforms['linux-amd64']).toBeDefined();
      }
    });

    it('rejects non-https, non-official host, credentials, port, fragment, and bad sha256', () => {
      const makeLock = (url: string, sha256 = 'a'.repeat(64)) => ({
        tools: {
          kind: {
            'v0.33.0': {
              platforms: {
                'linux-amd64': { url, sha256, kind: 'binary' },
              },
            },
          },
        },
      });

      expect(
        ToolsLockSchema.safeParse(
          makeLock('http://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64')
        ).success
      ).toBe(false);
      expect(
        ToolsLockSchema.safeParse(makeLock('https://evil.example.com/kind-linux-amd64')).success
      ).toBe(false);
      expect(
        ToolsLockSchema.safeParse(makeLock('https://get.helm.sh/helm-v4.3.1-linux-amd64.tar.gz')).success
      ).toBe(false);
      expect(
        ToolsLockSchema.safeParse(makeLock('https://user:pass@github.com/kind-linux-amd64')).success
      ).toBe(false);
      expect(
        ToolsLockSchema.safeParse(makeLock('https://github.com:8443/kind-linux-amd64')).success
      ).toBe(false);
      expect(
        ToolsLockSchema.safeParse(makeLock('https://github.com/kind-linux-amd64#frag')).success
      ).toBe(false);
      expect(
        ToolsLockSchema.safeParse(
          makeLock(
            'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64',
            'bad-hash'
          )
        ).success
      ).toBe(false);
    });
  });

  describe('toolPath and resolveTool', () => {
    it('throws when tool is missing and does NOT look in PATH', () => {
      const fakeBinDir = path.join(tmpDataDir, 'fake-path');
      fs.mkdirSync(fakeBinDir, { recursive: true });
      fs.writeFileSync(path.join(fakeBinDir, 'kind'), '#!/bin/sh\necho fake', { mode: 0o755 });
      process.env.PATH = `${fakeBinDir}:${process.env.PATH}`;

      expect(toolBinaryAbsent('kind', 'v0.33.0')).toBe(true);
      expect(() => toolPath('kind', 'v0.33.0')).toThrow(/not installed/i);
    });

    it('returns absolute paths for kind, kubectl and ttyd when installed with valid hashes', () => {
      const binaries = [
        {
          tool: 'kind',
          version: 'v0.33.0',
          url: 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64',
          payload: Buffer.from('kind-binary-bytes'),
        },
        {
          tool: 'kubectl',
          version: 'v1.37.0',
          url: 'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl',
          payload: Buffer.from('kubectl-binary-bytes'),
        },
        {
          tool: 'ttyd',
          version: 'v1.7.7',
          url: 'https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64',
          payload: Buffer.from('ttyd-binary-bytes'),
        },
      ];

      const lock: ToolsLock = { tools: {} };
      for (const b of binaries) {
        const hash = sha256Of(b.payload);
        const installedPath = path.join(tmpBinDir, `${b.tool}-${b.version}`);
        fs.writeFileSync(installedPath, b.payload, { mode: 0o755 });
        fs.writeFileSync(
          `${installedPath}.verified`,
          JSON.stringify({ sha256: hash, size: b.payload.length })
        );
        lock.tools[b.tool] = {
          [b.version]: {
            platforms: {
              'linux-amd64': { url: b.url, sha256: hash, kind: 'binary' },
            },
          },
        };
      }

      for (const b of binaries) {
        expect(toolBinaryAbsent(b.tool, b.version)).toBe(false);
        const resolved = toolPathWithLock(lock, b.tool, b.version);
        expect(path.isAbsolute(resolved)).toBe(true);
        expect(resolved).toBe(path.join(tmpBinDir, `${b.tool}-${b.version}`));
      }
    });

    it('rejects tampered binary bytes with ToolChecksumMismatchError', () => {
      const payload = Buffer.from('original-bytes');
      const expectedHash = sha256Of(payload);
      const installedPath = path.join(tmpBinDir, 'kind-v0.33.0');
      fs.writeFileSync(installedPath, Buffer.from('tampered-bytes'), { mode: 0o755 });
      fs.writeFileSync(
        `${installedPath}.verified`,
        JSON.stringify({ sha256: expectedHash, size: 'tampered-bytes'.length })
      );

      const lock: ToolsLock = {
        tools: {
          kind: {
            'v0.33.0': {
              platforms: {
                'linux-amd64': {
                  url: 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64',
                  sha256: expectedHash,
                  kind: 'binary',
                },
              },
            },
          },
        },
      };

      let caught: unknown;
      try {
        toolPathWithLock(lock, 'kind', 'v0.33.0');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ToolChecksumMismatchError);
      expect((caught as ToolChecksumMismatchError).code).toBe(ERROR_CODES.TOOL_CHECKSUM_MISMATCH);
    });

    it('rejects insecure bin directory permissions and symlinks', () => {
      const payload = Buffer.from('binary-bytes');
      const hash = sha256Of(payload);
      const installedPath = path.join(tmpBinDir, 'kind-v0.33.0');
      fs.writeFileSync(installedPath, payload, { mode: 0o755 });
      fs.writeFileSync(`${installedPath}.verified`, JSON.stringify({ sha256: hash, size: payload.length }));

      fs.chmodSync(tmpBinDir, 0o755);
      expect(() => toolPath('kind', 'v0.33.0')).toThrow(/insecure mode/i);
      fs.chmodSync(tmpBinDir, 0o700);

      fs.unlinkSync(installedPath);
      const target = path.join(tmpDataDir, 'real-bin');
      fs.writeFileSync(target, payload, { mode: 0o755 });
      fs.symlinkSync(target, installedPath);
      expect(() => toolPath('kind', 'v0.33.0')).toThrow(/symbolic link/i);
    });

    it('rejects prototype property names in resolveTool and fails closed on tar.gz without memberSha256', () => {
      const lock: ToolsLock = {
        tools: {
          kind: {
            'v0.33.0': {
              platforms: {
                'linux-amd64': {
                  url: 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64',
                  sha256: 'a'.repeat(64),
                  kind: 'binary',
                },
              },
            },
          },
        },
      };
      expect(() =>
        resolveTool('kind', 'v0.33.0', 'constructor' as unknown as 'linux-amd64', lock)
      ).toThrow(/not supported or not configured/i);
      expect(() => resolveTool('constructor', 'v0.33.0', 'linux-amd64', lock)).toThrow(
        /not found in lockfile/i
      );

      expect(() =>
        expectedInstalledSha256('kind', 'v0.33.0', {
          url: 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind.tar.gz',
          sha256: 'a'.repeat(64),
          kind: 'tar.gz',
          member: 'kind',
        })
      ).toThrow(/memberSha256/i);
    });
  });
});
