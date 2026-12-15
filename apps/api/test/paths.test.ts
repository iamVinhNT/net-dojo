import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { dataDir, sandboxImageTagPath, findRepoRoot } from '../src/config/paths.js';

describe('config/paths', () => {
  const originalEnv = process.env.NET_DOJO_DATA_DIR;

  beforeEach(() => {
    delete process.env.NET_DOJO_DATA_DIR;
  });

  afterEach(() => {
    if (originalEnv !== undefined) {
      process.env.NET_DOJO_DATA_DIR = originalEnv;
    } else {
      delete process.env.NET_DOJO_DATA_DIR;
    }
  });

  it('finds repo root by walking up to package.json with workspaces', () => {
    const root = findRepoRoot();
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.workspaces).toBeDefined();
    expect(Array.isArray(pkg.workspaces)).toBe(true);
  });

  it('dataDir defaults to <repoRoot>/.data when env var is not set', () => {
    const root = findRepoRoot();
    expect(dataDir()).toBe(path.join(root, '.data'));
  });

  it('dataDir respects NET_DOJO_DATA_DIR env var when set', () => {
    const customDir = path.join(os.tmpdir(), 'custom-net-dojo-data');
    process.env.NET_DOJO_DATA_DIR = customDir;
    expect(dataDir()).toBe(path.resolve(customDir));
  });

  it('F9: throws when NET_DOJO_DATA_DIR is not an absolute path', () => {
    process.env.NET_DOJO_DATA_DIR = 'relative/path/to/data';
    expect(() => dataDir()).toThrow(/NET_DOJO_DATA_DIR must be an absolute path/i);

    process.env.NET_DOJO_DATA_DIR = './relative-data';
    expect(() => dataDir()).toThrow(/NET_DOJO_DATA_DIR must be an absolute path/i);
  });

  it('sandboxImageTagPath returns <dataDir>/sandbox-image.tag', () => {
    expect(sandboxImageTagPath()).toBe(path.join(dataDir(), 'sandbox-image.tag'));
  });
});
