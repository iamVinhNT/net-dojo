import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  LAB_ERROR_CODES,
  LabDetailResponse,
  LabListResponse,
} from '@net-dojo/shared';
import { buildServer } from '../src/server/index.js';
import { clearLabCache, reloadLabs } from '../src/labs/loader/index.js';
import { injectLocal } from './helpers/inject.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, 'fixtures/labs');

describe('labs routes (GET /api/labs, GET /api/labs/:id)', () => {
  beforeEach(() => {
    reloadLabs(FIXTURES_DIR);
  });

  afterEach(() => {
    clearLabCache();
  });

  it('GET /api/labs returns LabListResponse matching shared schema', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs');

    expect(res.statusCode).toBe(200);
    const parsed = LabListResponse.parse(JSON.parse(res.body));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      id: 'fixture-gateway',
      module: 1,
      kind: 'incident',
      passed: false,
    });
  });

  it('GET /api/labs/:id returns LabDetailResponse with not-started attempt', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/fixture-gateway');

    expect(res.statusCode).toBe(200);
    const parsed = LabDetailResponse.parse(JSON.parse(res.body));
    expect(parsed.id).toBe('fixture-gateway');
    expect(parsed.nodes).toEqual(['client', 'router', 'server']);
    expect(parsed.sysAdmin).toBe(false);
    expect(parsed.attempt).toEqual({
      started: false,
      hintLevel: 0,
      solutionShown: false,
      passed: false,
    });
    expect(parsed.lesson).toContain('gateway');
  });

  it('GET /api/labs/:id returns 400 on invalid lab id', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/INVALID_ID!');

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('GET /api/labs/:id returns 404 LAB_NOT_FOUND on unknown lab id', async () => {
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/labs/does-not-exist');

    expect(res.statusCode).toBe(404);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(LAB_ERROR_CODES.LAB_NOT_FOUND);
  });

  it('logs startup validation problems, keeps serving, and returns LAB_CATALOG_INVALID without re-scanning disk', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-routes-broken-'));
    const brokenLab = path.join(tmpRoot, 'm01', 'fixture-gateway');
    fs.mkdirSync(brokenLab, { recursive: true });
    fs.cpSync(path.join(FIXTURES_DIR, 'm01/fixture-gateway'), brokenLab, { recursive: true });
    fs.rmSync(path.join(brokenLab, 'lesson.md'));

    const prevEnv = process.env.NET_DOJO_LABS_DIR;
    process.env.NET_DOJO_LABS_DIR = tmpRoot;
    clearLabCache();

    const logged: Array<Record<string, unknown>> = [];
    const stream = new Writable({
      write(chunk, _encoding, cb) {
        for (const line of chunk.toString().split('\n')) {
          if (!line.trim()) continue;
          try {
            logged.push(JSON.parse(line) as Record<string, unknown>);
          } catch {
            // ignore non-json
          }
        }
        cb();
      },
    });

    try {
      const server = buildServer({ port: 4100, logger: { level: 'error', stream } });
      expect(logged.some((entry) => String(entry.file ?? '').endsWith('lesson.md'))).toBe(true);

      // Remove broken dir to prove requests use cached startup error and do not re-scan disk
      fs.rmSync(tmpRoot, { recursive: true, force: true });

      const listRes = await injectLocal(server, '/api/labs');
      expect(listRes.statusCode).toBe(503);
      expect(JSON.parse(listRes.body).error.code).toBe('LAB_CATALOG_INVALID');

      const detailRes = await injectLocal(server, '/api/labs/fixture-gateway');
      expect(detailRes.statusCode).toBe(503);
      expect(JSON.parse(detailRes.body).error.code).toBe('LAB_CATALOG_INVALID');
    } finally {
      if (prevEnv === undefined) delete process.env.NET_DOJO_LABS_DIR;
      else process.env.NET_DOJO_LABS_DIR = prevEnv;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
