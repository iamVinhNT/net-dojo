import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES, LAB_ERROR_CODES } from '@net-dojo/shared';
import { findRepoRoot } from '../src/config/paths.js';
import { resetExamEngine, setExamEngine, type ExamEngine, type ExamOwner } from '../src/exam/index.js';
import { clearLabCache, reloadLabs, validateLabs } from '../src/labs/loader/index.js';
import { LabRuntime, clearSandboxLock, resetLabRuntime } from '../src/labs/runtime/index.js';
import { ProgressStore } from '../src/progress/index.js';
import { buildServer } from '../src/server/index.js';
import { EnvNotReadyError, TerminalBadRequestError, startSession } from '../src/terminal/index.js';
import { _resetSessionManagerForTesting, _setDockerOpsForTesting } from '../src/terminal/session-manager.js';
import { injectLocal } from './helpers/inject.js';

// Task 7b of docs/plans/2026-12-16-phase4-stage-b.md: the AC22 gate on lab and env routes, and the
// exam as owner of the sandbox for Topology and Terminal (docs/ARCHITECTURE.md "Chủ của sandbox").

const FIXTURES_DIR = path.join(findRepoRoot(), 'apps/api/test/fixtures/labs');
const incident = validateLabs(path.join(findRepoRoot(), 'apps/api/test/fixtures/mocks')).mocks[0]!.labs[0]!;

function fakeEngine(gateClosed: boolean, owner: ExamOwner | null): ExamEngine {
  return { gateClosed: () => gateClosed, owner: () => owner } as unknown as ExamEngine;
}

let prevDataDir: string | undefined;
let dataDir: string;

beforeEach(() => {
  prevDataDir = process.env.NET_DOJO_DATA_DIR;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-exam-gate-'));
  process.env.NET_DOJO_DATA_DIR = dataDir;
  reloadLabs(FIXTURES_DIR);
});

afterEach(async () => {
  resetExamEngine();
  resetLabRuntime();
  clearSandboxLock();
  clearLabCache();
  await _resetSessionManagerForTesting();
  if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
  else process.env.NET_DOJO_DATA_DIR = prevDataDir;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('AC22 gate while an exam runs', () => {
  const gated: Array<[string, string]> = [
    ['POST', '/api/labs/fixture-gateway/start'],
    ['POST', '/api/labs/fixture-gateway/reset'],
    ['POST', '/api/labs/fixture-gateway/hints/1'],
    ['POST', '/api/labs/fixture-gateway/solution'],
    ['DELETE', '/api/env/sandbox'],
  ];

  it.each(gated)('%s %s returns 409 EXAM_IN_PROGRESS', async (method, url) => {
    setExamEngine(fakeEngine(true, null));
    const server = buildServer();
    const res = await injectLocal(server, { method: method as 'POST' | 'DELETE', url });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error.code).toBe(ERROR_CODES.EXAM_IN_PROGRESS);
    await server.close();
  });

  it('lets hints through when no exam runs', async () => {
    setExamEngine(fakeEngine(false, null));
    const server = buildServer();
    const res = await injectLocal(server, { method: 'POST', url: '/api/labs/fixture-gateway/hints/1' });
    expect(res.statusCode).toBe(200);
    await server.close();
  });
});

describe('Topology while the exam owns the sandbox', () => {
  const mock = validateLabs(path.join(findRepoRoot(), 'apps/api/test/fixtures/mocks')).mocks[0]!;
  const owner: ExamOwner = {
    nodes: new Set(incident.topology!.nodes),
    incidents: new Set(mock.labs.map((l) => l.id)),
    current: incident,
  };

  it('another incident of the exam is 409 LAB_NOT_STARTED, not 404', async () => {
    setExamEngine(fakeEngine(true, owner));
    const server = buildServer();
    const res = await injectLocal(server, `/api/labs/${mock.labs[1]!.id}/topology`);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error.code).toBe(LAB_ERROR_CODES.LAB_NOT_STARTED);
    await server.close();
  });

  it('a catalog lab has no topology (409 LAB_NOT_STARTED)', async () => {
    setExamEngine(fakeEngine(true, owner));
    const server = buildServer();
    const res = await injectLocal(server, '/api/labs/fixture-gateway/topology');
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error.code).toBe(LAB_ERROR_CODES.LAB_NOT_STARTED);
    await server.close();
  });

  it('an unknown id is 404', async () => {
    setExamEngine(fakeEngine(true, owner));
    const server = buildServer();
    const res = await injectLocal(server, '/api/labs/no-such-lab/topology');
    expect(res.statusCode).toBe(404);
    await server.close();
  });

  it('an incident id is 404 when no exam runs', async () => {
    setExamEngine(fakeEngine(false, null));
    const server = buildServer();
    const res = await injectLocal(server, `/api/labs/${incident.id}/topology`);
    expect(res.statusCode).toBe(404);
    await server.close();
  });
});

describe('Terminal while the exam owns the sandbox', () => {
  const runtime = () =>
    new LabRuntime({ getLabs: () => [], progress: new ProgressStore(path.join(dataDir, 'progress.json')) });
  const examNode = incident.topology!.nodes[0]!;

  it('refuses a node outside the exam', async () => {
    const owner: ExamOwner = { nodes: new Set([examNode]), incidents: new Set([incident.id]), current: incident };
    await expect(startSession('sandbox', 'ghost', { runtime: runtime(), examOwner: () => owner })).rejects.toBeInstanceOf(
      TerminalBadRequestError,
    );
  });

  it('opens a shell on an exam node with no lab running', async () => {
    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.18.0.5',
      execDetached: async () => {},
      killTtyd: async () => {},
    });
    const owner: ExamOwner = { nodes: new Set([examNode]), incidents: new Set([incident.id]), current: incident };
    const session = await startSession('sandbox', examNode, {
      runtime: runtime(),
      examOwner: () => owner,
      waitForTtyd: async () => true,
    });
    expect(session.node).toBe(examNode);
  });

  it('a shell whose exam ended while ttyd started is killed, not registered (sandbox review r1 follow-up 3)', async () => {
    let killed = 0;
    _setDockerOpsForTesting({
      containerState: async () => 'running',
      containerIp: async () => '172.18.0.5',
      execDetached: async () => {},
      killTtyd: async () => void killed++,
    });
    const owner: ExamOwner = { nodes: new Set([examNode]), incidents: new Set([incident.id]), current: incident };
    let ended = false;
    await expect(
      startSession('sandbox', examNode, {
        runtime: runtime(),
        examOwner: () => (ended ? null : owner),
        waitForTtyd: async () => ((ended = true), true),
      }),
    ).rejects.toBeInstanceOf(EnvNotReadyError);
    expect(killed).toBe(1);
  });

  it('without an exam, no running lab still means 409', async () => {
    await expect(startSession('sandbox', examNode, { runtime: runtime(), examOwner: () => null })).rejects.toBeInstanceOf(
      EnvNotReadyError,
    );
  });
});
