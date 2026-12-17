import type { ToolsLock } from './schema.js';

/**
 * Pure in-memory holder for test-only injection (no fs, no env).
 * Used exclusively by tests to supply an alternative lock or data directory.
 */
interface TestSeamState {
  lock: ToolsLock | null;
  dataDir: string | null;
}

const state: TestSeamState = {
  lock: null,
  dataDir: null,
};

export function setTestToolsLock(lock: ToolsLock | null): void {
  state.lock = lock;
}

export function getTestToolsLock(): ToolsLock | null {
  return state.lock;
}

export function setTestDataDir(dir: string | null): void {
  state.dataDir = dir;
}

export function getTestDataDir(): string | null {
  return state.dataDir;
}

export function resetTestSeam(): void {
  state.lock = null;
  state.dataDir = null;
}
