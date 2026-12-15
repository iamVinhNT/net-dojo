import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { runPreflight, probeDocker, type PreflightProbes } from '../src/preflight/index.js';
import { buildServer } from '../src/server/index.js';
import { setPreflightProbes } from '../src/routes/preflight.js';
import { injectLocal } from './helpers/inject.js';

const GB = 1024 ** 3;
const healthy: PreflightProbes = {
  docker: async () => 'ok',
  cgroupVersion: async () => 2,
  freeDiskBytes: async () => 50 * GB,
  availableMemoryBytes: async () => 8 * GB,
  dockerHost: () => undefined,
  securityModule: async () => 'apparmor',
};

afterEach(() => setPreflightProbes({}));

describe('runPreflight (PRD AC8)', () => {
  it('passes on a healthy host', async () => {
    const r = await runPreflight(healthy);
    expect(r.ok).toBe(true);
    expect(r.checks.every((c) => c.ok)).toBe(true);
  });

  it.each([
    ['Docker not running', { docker: async () => 'not-running' as const }, 'DOCKER_UNAVAILABLE', 'systemctl start docker'],
    ['no permission on the Docker socket', { docker: async () => 'no-permission' as const }, 'DOCKER_PERMISSION', 'usermod -aG docker'],
    ['cgroup v1', { cgroupVersion: async () => 1 as const }, 'CGROUP_V1', 'cgroup v2'],
    ['a remote DOCKER_HOST', { dockerHost: () => 'tcp://user:secret@10.0.0.5:2376' }, 'DOCKER_HOST_NOT_LOCAL', 'Unset it'],
    ['low disk', { freeDiskBytes: async () => 1 * GB }, 'DISK_LOW', 'Free at least'],
    ['low memory', { availableMemoryBytes: async () => 0.5 * GB }, 'MEMORY_LOW', 'Close some applications'],
  ])('fails with a clear message when %s', async (_what, override, code, hint) => {
    const r = await runPreflight({ ...healthy, ...override });
    expect(r.ok).toBe(false);
    const failed = r.checks.find((c) => !c.ok);
    expect(failed?.code).toBe(code);
    expect(failed?.message).toContain(hint);
    expect(JSON.stringify(r)).not.toContain('secret');
  });

  it('warns but passes when disk or memory is short of the whole course', async () => {
    const r = await runPreflight({ ...healthy, freeDiskBytes: async () => 10 * GB, availableMemoryBytes: async () => 2 * GB });
    expect(r.ok).toBe(true);
    expect(r.checks.filter((c) => c.severity === 'warning').map((c) => c.code).sort()).toEqual(['DISK_LOW', 'MEMORY_LOW']);
  });

  it('warns but passes under SELinux enforcing', async () => {
    const r = await runPreflight({ ...healthy, securityModule: async () => 'selinux-enforcing' });
    expect(r.ok).toBe(true);
    expect(r.checks.find((c) => c.code === 'SELINUX_ENFORCING')?.severity).toBe('warning');
  });

  it('does not probe Docker when DOCKER_HOST is remote', async () => {
    let probed = false;
    await runPreflight({ ...healthy, dockerHost: () => 'ssh://host', docker: async () => ((probed = true), 'ok') });
    expect(probed).toBe(false);
  });
});

describe('probeDocker', () => {
  it('reports not-running for a missing socket', async () => {
    expect(await probeDocker(path.join(os.tmpdir(), 'net-dojo-no-such.sock'))).toBe('not-running');
  });

  it.skipIf(process.getuid?.() === 0)('reports no-permission for a socket the user may not open', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-sock-'));
    const sock = path.join(dir, 'd.sock');
    const srv = net.createServer().listen(sock);
    await new Promise((r) => srv.once('listening', r));
    fs.chmodSync(sock, 0o000);
    try {
      expect(await probeDocker(sock)).toBe('no-permission');
    } finally {
      srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('GET /api/preflight', () => {
  it('returns the report', async () => {
    setPreflightProbes({ ...healthy, docker: async () => 'not-running' });
    const server = buildServer({ port: 4100 });
    const res = await injectLocal(server, '/api/preflight', 4100);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: false });
    await server.close();
  });
});
