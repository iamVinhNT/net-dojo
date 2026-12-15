import fs from 'node:fs';
import http from 'node:http';
import { isLocalDockerHost } from '../docker/host.js';

// GET /api/preflight (PRD AC8). Probes adapted from Kube Dojo ce7085b preflight/, with Net Dojo
// thresholds and a separate "no permission" result so the page can say what to do.

export type DockerProbe = 'ok' | 'not-running' | 'no-permission';
/** The sandbox runs with apparmor=unconfined (D1); SELinux in enforcing mode may still block netns. */
export type SecurityModule = 'apparmor' | 'selinux-enforcing' | 'none';

export interface PreflightProbes {
  docker: () => Promise<DockerProbe>;
  cgroupVersion: () => Promise<1 | 2 | 'unknown'>;
  freeDiskBytes: () => Promise<number>;
  availableMemoryBytes: () => Promise<number>;
  dockerHost: () => string | undefined;
  securityModule: () => Promise<SecurityModule>;
}

export interface PreflightCheck {
  code: 'DOCKER_HOST_NOT_LOCAL' | 'DOCKER_UNAVAILABLE' | 'DOCKER_PERMISSION' | 'CGROUP_V1' | 'CGROUP_UNKNOWN' | 'DISK_LOW' | 'MEMORY_LOW' | 'SELINUX_ENFORCING';
  ok: boolean;
  severity: 'error' | 'warning';
  /** What is wrong and what to do, in English (UI labels are English). */
  message: string;
}

export interface PreflightReport {
  ok: boolean;
  checks: PreflightCheck[];
}

const GB = 1024 ** 3;
/** The sandbox image and its containers need about 1 GB; the whole course with kind needs 20 GB (PRD Constraints). */
export const MIN_FREE_DISK = 2 * GB;
export const WARN_FREE_DISK = 20 * GB;
export const MIN_AVAILABLE_MEMORY = 1 * GB;
export const WARN_AVAILABLE_MEMORY = 4 * GB;

export function dockerSocketPath(host = process.env.DOCKER_HOST): string {
  return host && host.startsWith('unix://') ? host.slice('unix://'.length) : '/var/run/docker.sock';
}

export function probeDocker(socketPath = dockerSocketPath(), timeoutMs = 2_000): Promise<DockerProbe> {
  return new Promise((resolve) => {
    const req = http.get({ socketPath, path: '/_ping', timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200 ? 'ok' : 'not-running');
    });
    req.on('timeout', () => {
      req.destroy();
      resolve('not-running');
    });
    req.on('error', (err: NodeJS.ErrnoException) => resolve(err.code === 'EACCES' ? 'no-permission' : 'not-running'));
  });
}

export async function probeCgroupVersion(): Promise<1 | 2 | 'unknown'> {
  if (fs.existsSync('/sys/fs/cgroup/cgroup.controllers')) return 2;
  return fs.existsSync('/sys/fs/cgroup') ? 1 : 'unknown';
}

export async function probeSecurityModule(): Promise<SecurityModule> {
  const read = (f: string) => fs.promises.readFile(f, 'utf8').then((s) => s.trim(), () => '');
  if ((await read('/sys/fs/selinux/enforce')) === '1') return 'selinux-enforcing';
  return (await read('/sys/module/apparmor/parameters/enabled')) === 'Y' ? 'apparmor' : 'none';
}

export const defaultProbes: PreflightProbes = {
  docker: () => probeDocker(),
  cgroupVersion: probeCgroupVersion,
  freeDiskBytes: async () => {
    // Images and containers live under Docker's data root; ponytail: assumes the default
    // /var/lib/docker, falls back to the repo disk; read DockerRootDir from /info if a host moves it.
    const target = fs.existsSync('/var/lib/docker') ? '/var/lib/docker' : process.cwd();
    const s = await fs.promises.statfs(target);
    return Number(BigInt(s.bavail) * BigInt(s.bsize));
  },
  availableMemoryBytes: async () => {
    const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(await fs.promises.readFile('/proc/meminfo', 'utf8'));
    if (!m?.[1]) throw new Error('MemAvailable not found in /proc/meminfo');
    return Number(m[1]) * 1024;
  },
  dockerHost: () => process.env.DOCKER_HOST,
  securityModule: probeSecurityModule,
};

const gb = (n: number) => `${(n / GB).toFixed(1)} GB`;

export async function runPreflight(overrides: Partial<PreflightProbes> = {}): Promise<PreflightReport> {
  const p = { ...defaultProbes, ...overrides };
  const checks: PreflightCheck[] = [];
  const add = (c: PreflightCheck) => checks.push(c);
  const failed = (err: unknown) => (err instanceof Error ? err.message : String(err));

  // The DOCKER_HOST value is never echoed: a tcp:// or ssh:// URL may carry credentials.
  if (!isLocalDockerHost(p.dockerHost())) {
    add({ code: 'DOCKER_HOST_NOT_LOCAL', ok: false, severity: 'error', message: 'DOCKER_HOST points to a remote Docker endpoint. Unset it: Net Dojo only uses the local Docker daemon.' });
  } else {
    const docker = await p.docker().catch(() => 'not-running' as const);
    if (docker === 'ok') {
      add({ code: 'DOCKER_UNAVAILABLE', ok: true, severity: 'error', message: 'Docker is running and you may use it.' });
    } else if (docker === 'no-permission') {
      add({ code: 'DOCKER_PERMISSION', ok: false, severity: 'error', message: 'You have no permission to use Docker. Run `sudo usermod -aG docker $USER`, then log out and back in.' });
    } else {
      add({ code: 'DOCKER_UNAVAILABLE', ok: false, severity: 'error', message: 'Docker is not running. Start it with `sudo systemctl start docker`, then check again.' });
    }
  }

  try {
    const v = await p.cgroupVersion();
    if (v === 2) add({ code: 'CGROUP_V1', ok: true, severity: 'error', message: 'The host uses cgroup v2.' });
    else if (v === 1) add({ code: 'CGROUP_V1', ok: false, severity: 'error', message: 'The host uses cgroup v1. Net Dojo needs cgroup v2 (Ubuntu 22.04+ or Debian 12+ use it by default).' });
    else add({ code: 'CGROUP_UNKNOWN', ok: true, severity: 'warning', message: 'Could not tell the cgroup version. Net Dojo needs cgroup v2.' });
  } catch (err) {
    add({ code: 'CGROUP_UNKNOWN', ok: false, severity: 'error', message: `cgroup check failed: ${failed(err)}.` });
  }

  try {
    const disk = await p.freeDiskBytes();
    if (disk < MIN_FREE_DISK) add({ code: 'DISK_LOW', ok: false, severity: 'error', message: `Only ${gb(disk)} of disk is free. Free at least ${gb(MIN_FREE_DISK)} to run the sandbox.` });
    else if (disk < WARN_FREE_DISK) add({ code: 'DISK_LOW', ok: true, severity: 'warning', message: `${gb(disk)} of disk is free. The whole course (Docker and Kubernetes modules) needs about ${gb(WARN_FREE_DISK)}.` });
    else add({ code: 'DISK_LOW', ok: true, severity: 'error', message: `${gb(disk)} of disk is free.` });
  } catch (err) {
    add({ code: 'DISK_LOW', ok: false, severity: 'error', message: `Disk check failed: ${failed(err)}.` });
  }

  try {
    const mem = await p.availableMemoryBytes();
    if (mem < MIN_AVAILABLE_MEMORY) add({ code: 'MEMORY_LOW', ok: false, severity: 'error', message: `Only ${gb(mem)} of memory is available. Close some applications: the sandbox needs ${gb(MIN_AVAILABLE_MEMORY)}.` });
    else if (mem < WARN_AVAILABLE_MEMORY) add({ code: 'MEMORY_LOW', ok: true, severity: 'warning', message: `${gb(mem)} of memory is available. The Kubernetes module needs about ${gb(WARN_AVAILABLE_MEMORY)}.` });
    else add({ code: 'MEMORY_LOW', ok: true, severity: 'error', message: `${gb(mem)} of memory is available.` });
  } catch (err) {
    add({ code: 'MEMORY_LOW', ok: false, severity: 'error', message: `Memory check failed: ${failed(err)}.` });
  }

  const lsm = await p.securityModule().catch(() => 'none' as const);
  if (lsm === 'selinux-enforcing') {
    add({ code: 'SELINUX_ENFORCING', ok: true, severity: 'warning', message: 'SELinux is enforcing. Net Dojo is tested with AppArmor; if the sandbox fails to start, check the SELinux audit log.' });
  } else {
    add({ code: 'SELINUX_ENFORCING', ok: true, severity: 'error', message: lsm === 'apparmor' ? 'AppArmor is on; the sandbox runs unconfined by design (D1).' : 'No AppArmor or SELinux enforcement found.' });
  }

  // ponytail: no port probe; the API answers here only once it holds 127.0.0.1:4100, and Vite
  // (strictPort) fails loudly when 5273 is taken.
  return { ok: !checks.some((c) => !c.ok && c.severity === 'error'), checks };
}
