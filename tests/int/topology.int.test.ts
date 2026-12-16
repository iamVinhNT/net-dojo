import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const hex = Math.random().toString(16).slice(2, 8).padEnd(6, '0');
  process.env.NET_DOJO_SANDBOX_CONTAINER = `net-dojo-test-topo-${hex}`;
  process.env.NET_DOJO_SANDBOX_NETWORK = `net-dojo-test-toponet-${hex}`;
});
import { LAB_ERROR_CODES, TopologyResponse } from '@net-dojo/shared';
import {
  SANDBOX_CONTAINER,
  SANDBOX_NETWORK,
  deleteSandbox,
  execInNode,
} from '../../apps/api/src/env/sandbox.js';
import { clearLabCache, reloadLabs } from '../../apps/api/src/labs/loader/index.js';
import { clearSandboxLock, resetLabRuntime } from '../../apps/api/src/labs/runtime/index.js';
import { buildServer } from '../../apps/api/src/server/index.js';
import { injectLocal } from '../../apps/api/test/helpers/inject.js';
import { sandboxImage, skipDocker } from './helpers/sandbox.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../../apps/api/test/fixtures/labs');

describe.skipIf(skipDocker)('GET /api/labs/:id/topology integration (real sandbox, A1)', () => {
  let prevDataDir: string | undefined;
  let tempDataDir: string;

  beforeEach(() => {
    prevDataDir = process.env.NET_DOJO_DATA_DIR;
    const tag = sandboxImage();
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-topology-int-'));
    fs.writeFileSync(path.join(tempDataDir, 'sandbox-image.tag'), `${tag}\n`, 'utf8');
    process.env.NET_DOJO_DATA_DIR = tempDataDir;
    reloadLabs(FIXTURES_DIR);
  });

  afterEach(async () => {
    clearSandboxLock();
    resetLabRuntime();
    clearLabCache();
    expect(SANDBOX_CONTAINER).toMatch(/^net-dojo-test-/);
    expect(SANDBOX_NETWORK).toMatch(/^net-dojo-test-/);
    await deleteSandbox({ containerName: SANDBOX_CONTAINER, networkName: SANDBOX_NETWORK }).catch(() => {});
    if (prevDataDir === undefined) delete process.env.NET_DOJO_DATA_DIR;
    else process.env.NET_DOJO_DATA_DIR = prevDataDir;
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    expect(SANDBOX_CONTAINER).toMatch(/^net-dojo-test-/);
    expect(SANDBOX_NETWORK).toMatch(/^net-dojo-test-/);
    await deleteSandbox({ containerName: SANDBOX_CONTAINER, networkName: SANDBOX_NETWORK }).catch(() => {});
  });

  it('returns declared + live topology and reflects address and route changes made via node-shell', async () => {
    const server = buildServer({ port: 4100 });

    const notStarted = await injectLocal(server, '/api/labs/fixture-gateway/topology');
    expect(notStarted.statusCode).toBe(409);
    expect(JSON.parse(notStarted.body).error.code).toBe(LAB_ERROR_CODES.LAB_NOT_STARTED);

    const startRes = await injectLocal(server, {
      method: 'POST',
      url: '/api/labs/fixture-gateway/start',
      headers: {
        origin: 'http://127.0.0.1:4100',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(startRes.statusCode).toBe(200);

    const beforeRes = await injectLocal(server, '/api/labs/fixture-gateway/topology');
    expect(beforeRes.statusCode).toBe(200);
    const before = TopologyResponse.parse(JSON.parse(beforeRes.body));

    expect(before.declared.nodes).toEqual(['client', 'router', 'server']);
    expect(before.live.map((n) => n.node)).toEqual(['client', 'router', 'server']);

    const clientBefore = before.live.find((n) => n.node === 'client')!;
    expect(clientBefore.interfaces.some((i) => i.name === 'lo')).toBe(false);
    const eth0Before = clientBefore.interfaces.find((i) => i.name === 'eth0')!;
    expect(eth0Before.up).toBe(true);
    expect(eth0Before.addresses).toContain('10.10.1.2/24');
    expect(eth0Before.addresses).not.toContain('10.10.99.2/24');
    expect(eth0Before.addresses.some((a) => a.toLowerCase().startsWith('fe80:'))).toBe(false);
    expect(clientBefore.routes).toContainEqual({
      to: 'default',
      via: '10.10.1.1',
      dev: 'eth0',
    });

    // Mutate address and route inside `client` through node-shell, as a learner would
    await execInNode(SANDBOX_CONTAINER, 'client', [
      '/usr/sbin/ip',
      'addr',
      'add',
      '10.10.99.2/24',
      'dev',
      'eth0',
    ]);
    await execInNode(SANDBOX_CONTAINER, 'client', [
      '/usr/sbin/ip',
      'route',
      'add',
      '10.20.0.0/24',
      'via',
      '10.10.1.1',
      'dev',
      'eth0',
    ]);

    const afterRes = await injectLocal(server, '/api/labs/fixture-gateway/topology');
    expect(afterRes.statusCode).toBe(200);
    const after = TopologyResponse.parse(JSON.parse(afterRes.body));

    const clientAfter = after.live.find((n) => n.node === 'client')!;
    const eth0After = clientAfter.interfaces.find((i) => i.name === 'eth0')!;
    expect(eth0After.addresses).toContain('10.10.1.2/24');
    expect(eth0After.addresses).toContain('10.10.99.2/24');
    expect(clientAfter.routes).toContainEqual({
      to: '10.20.0.0/24',
      via: '10.10.1.1',
      dev: 'eth0',
    });
  }, 60_000);
});
