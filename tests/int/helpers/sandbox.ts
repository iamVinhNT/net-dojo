import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sandboxImageTagPath } from '../../../apps/api/src/config/paths.js';
import { SANDBOX_IMAGE_REPO, contextHash } from '../../../apps/api/src/env/sandbox-image.js';

// Test helpers for the network sandbox. Every container they create is named net-dojo-test-*,
// never net-dojo-sandbox, so a test never touches the learner's real sandbox.

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(file: string, args: string[], timeoutMs = 60_000): Promise<Result> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export const skipDocker = process.env.NET_DOJO_SKIP_DOCKER_TESTS === '1';

export function sandboxImage(): string {
  const file = sandboxImageTagPath();
  if (!fs.existsSync(file)) throw new Error(`${file} is missing: run npm run sandbox:build first`);
  const tag = fs.readFileSync(file, 'utf8').trim();
  const want = `${SANDBOX_IMAGE_REPO}:${contextHash(path.resolve(import.meta.dirname, '../../../images/sandbox'))}`;
  // A stale tag would test an old node-shell after an edit.
  if (tag !== want) throw new Error(`${file} names ${tag}, but images/sandbox is ${want}: run npm run sandbox:build`);
  return tag;
}

export const TMPFS_PATHS = ['/tmp', '/run', '/var', '/root', '/home', '/srv/lab'];

/** docker run flags of the sandbox (docs/ARCHITECTURE.md "Sandbox mạng"), minus name and network. */
export function sandboxFlags(capFlags: string[]): string[] {
  return [
    '--read-only',
    '--init',
    ...TMPFS_PATHS.flatMap((p) => ['--tmpfs', `${p}:rw,noexec,nosuid,nodev`]),
    ...capFlags,
    '--security-opt',
    'apparmor=unconfined',
  ];
}

export function testName(label: string): string {
  return `net-dojo-test-${label}-${randomBytes(3).toString('hex')}`;
}

export class TestSandbox {
  constructor(readonly name: string) {}

  static async start(label: string, capFlags: string[]): Promise<TestSandbox> {
    const box = new TestSandbox(testName(label));
    const res = await run('docker', ['run', '-d', '--name', box.name, '--network', 'none', ...sandboxFlags(capFlags), sandboxImage()]);
    if (res.code !== 0) {
      await box.remove(); // docker run may have created the container before failing to start it
      throw new Error(`docker run failed: ${res.stderr}`);
    }
    return box;
  }

  /** Runs argv in the container with full privileges, as the API does. */
  exec(argv: string[], opts: string[] = []): Promise<Result> {
    return run('docker', ['exec', ...opts, this.name, ...argv]);
  }

  /** Runs a bash script inside a node through node-shell, as the learner would. */
  shell(node: string, script: string, flags: string[] = []): Promise<Result> {
    return this.exec(['/usr/local/bin/node-shell', ...flags, node, '/bin/bash', '-c', script]);
  }

  async remove(): Promise<void> {
    await run('docker', ['rm', '-f', this.name]);
  }
}
