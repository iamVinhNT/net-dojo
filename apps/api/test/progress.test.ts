import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROGRESS_STATE_UNREADABLE,
  ProgressStore,
  ProgressUnreadableError,
  readProgressFile,
  writeProgressFileAtomic,
} from '../src/progress/index.js';

describe('progress file and store', () => {
  let tmpDir: string;
  let file: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-progress-test-'));
    file = path.join(tmpDir, 'progress.json');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns absent when file does not exist and writes atomically on first check', () => {
    expect(readProgressFile(file)).toEqual({ kind: 'absent' });

    const fixedNow = new Date('2026-12-16T08:00:00.000Z');
    const store = new ProgressStore(file, { now: () => fixedNow });

    expect(store.getAll()).toEqual({ version: 1, labs: {} });
    expect(store.getLab('fixture-gateway')).toBeUndefined();

    const saved = store.recordCheck('fixture-gateway', { passed: false, assisted: false });
    expect(saved).toBe(true);
    expect(fs.existsSync(file)).toBe(true);

    // No temp files left behind
    const leftoverTmp = fs.readdirSync(tmpDir).filter((name) => name.endsWith('.tmp'));
    expect(leftoverTmp).toEqual([]);

    expect(store.getAll()).toEqual({
      version: 1,
      labs: {
        'fixture-gateway': {
          attempts: 1,
          assisted: false,
          lastCheckAt: '2026-12-16T08:00:00.000Z',
        },
      },
    });
  });

  it('records passedAt and assisted on first pass and preserves them on later checks', () => {
    let clock = new Date('2026-12-16T08:00:00.000Z');
    const store = new ProgressStore(file, { now: () => clock });

    store.recordCheck('lab-a', { passed: false, assisted: true });
    expect(store.getLab('lab-a')).toEqual({
      attempts: 1,
      assisted: false,
      lastCheckAt: '2026-12-16T08:00:00.000Z',
    });

    clock = new Date('2026-12-16T08:05:00.000Z');
    store.recordCheck('lab-a', { passed: true, assisted: true });
    expect(store.getLab('lab-a')).toEqual({
      attempts: 2,
      assisted: true,
      passedAt: '2026-12-16T08:05:00.000Z',
      lastCheckAt: '2026-12-16T08:05:00.000Z',
    });

    // Later unassisted check does not overwrite first-pass passedAt or assisted
    clock = new Date('2026-12-16T08:10:00.000Z');
    store.recordCheck('lab-a', { passed: true, assisted: false });
    expect(store.getLab('lab-a')).toEqual({
      attempts: 3,
      assisted: true,
      passedAt: '2026-12-16T08:05:00.000Z',
      lastCheckAt: '2026-12-16T08:10:00.000Z',
    });
  });

  it('moves corrupt JSON aside once, reports 503 on first read, then saves later passes to a fresh file', () => {
    fs.writeFileSync(file, '{not valid json', 'utf8');
    const logger = { error: vi.fn() };
    const store = new ProgressStore(file, {
      now: () => new Date('2026-12-16T09:00:00.000Z'),
      logger,
    });

    let caught: unknown;
    try {
      store.getAll();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ProgressUnreadableError);
    expect((caught as ProgressUnreadableError).code).toBe(PROGRESS_STATE_UNREADABLE);
    expect((caught as ProgressUnreadableError).statusCode).toBe(503);

    // Corrupt file was moved aside under .corrupt-* and original content preserved
    expect(fs.existsSync(file)).toBe(false);
    const corruptFiles = fs.readdirSync(tmpDir).filter((n) => n.startsWith('progress.json.corrupt-'));
    expect(corruptFiles).toHaveLength(1);
    expect(fs.readFileSync(path.join(tmpDir, corruptFiles[0]!), 'utf8')).toBe('{not valid json');
    expect(logger.error).toHaveBeenCalled();

    // Subsequent recordCheck uses a fresh file and persists without restart
    const saved = store.recordCheck('fixture-gateway', { passed: true, assisted: false });
    expect(saved).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
    expect(store.getLab('fixture-gateway')?.passedAt).toBe('2026-12-16T09:00:00.000Z');
  });

  it('returns false on first recordCheck of a corrupt file, moves it aside once, and saves the next pass', () => {
    fs.writeFileSync(file, '{not valid json', 'utf8');
    const logger = { error: vi.fn() };
    const store = new ProgressStore(file, {
      now: () => new Date('2026-12-16T09:00:00.000Z'),
      logger,
    });

    expect(store.recordCheck('fixture-gateway', { passed: true, assisted: false })).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readdirSync(tmpDir).filter((n) => n.startsWith('progress.json.corrupt-'))).toHaveLength(1);

    // Later pass saves to the fresh file without restart
    expect(store.recordCheck('fixture-gateway', { passed: true, assisted: false })).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
    expect(store.getLab('fixture-gateway')?.passedAt).toBe('2026-12-16T09:00:00.000Z');
  });

  it('treats wrong-shape JSON as corrupt, moves it aside once, and recovers on next write', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, labs: { BAD_ID: { attempts: -1 } } }), 'utf8');
    const store = new ProgressStore(file, { logger: { error: vi.fn() } });

    expect(() => store.getAll()).toThrow(ProgressUnreadableError);
    expect(fs.existsSync(file)).toBe(false);
    expect(store.recordCheck('fixture-gateway', { passed: true, assisted: false })).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('refuses to read symlinks (treats as corrupt)', () => {
    const target = path.join(tmpDir, 'real.json');
    fs.writeFileSync(target, JSON.stringify({ version: 1, labs: {} }), 'utf8');
    fs.symlinkSync(target, file);

    expect(readProgressFile(file).kind).toBe('corrupt');
  });

  it('keeps newer-version file untouched and refuses to write', () => {
    const newerContent = JSON.stringify({ version: 99, labs: {} });
    fs.writeFileSync(file, newerContent, 'utf8');
    const logger = { error: vi.fn() };
    const store = new ProgressStore(file, { logger });

    expect(() => store.getAll()).toThrow(ProgressUnreadableError);
    expect(store.recordCheck('fixture-gateway', { passed: true, assisted: false })).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(newerContent);
  });

  it('keeps unreadable file (EACCES) untouched and refuses to write', () => {
    writeProgressFileAtomic(file, { version: 1, labs: {} });
    fs.chmodSync(file, 0o000);
    const logger = { error: vi.fn() };
    const store = new ProgressStore(file, { logger });

    // Skip if running as root where chmod 000 still allows read
    const readRes = readProgressFile(file);
    if (readRes.kind === 'unreadable') {
      expect(() => store.getAll()).toThrow(ProgressUnreadableError);
      try {
        store.getAll();
      } catch (err) {
        expect((err as ProgressUnreadableError).message).not.toContain('/');
      }
      expect(store.recordCheck('fixture-gateway', { passed: true, assisted: false })).toBe(false);
    }
    fs.chmodSync(file, 0o600);
  });
});
