import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { ERROR_CODES } from '@net-dojo/shared';
import {
  installTool,
  installAllTools,
  toolPath,
  ToolChecksumMismatchError,
  clearBinaryHashCacheForTesting,
  type ToolsLock,
} from '../src/tools/index.js';
import { setTestToolsLock, resetTestSeam } from '../src/tools/test-seam.js';

function sha256Of(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function createTestTarGz(memberName: string, content: Buffer): { archive: Buffer; hash: string } {
  const header = Buffer.alloc(512);
  header.write(memberName, 0, 100, 'utf8');
  header.write('0000755\0', 100, 8, 'ascii');
  header.write('0001750\0', 108, 8, 'ascii');
  header.write('0001750\0', 116, 8, 'ascii');
  header.write(content.length.toString(8).padStart(11, '0') + ' ', 124, 12, 'ascii');
  header.write('14000000000 ', 136, 12, 'ascii');
  header.write('        ', 148, 8, 'ascii');
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');

  let chksum = 0;
  for (let i = 0; i < 512; i++) chksum += header[i]!;
  header.write(chksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');

  const dataBlock = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  content.copy(dataBlock);
  const tarData = Buffer.concat([header, dataBlock, Buffer.alloc(1024)]);
  const archive = zlib.gzipSync(tarData);
  return { archive, hash: sha256Of(archive) };
}

function makeFakeFetch(
  routes: Record<string, () => Response | Promise<Response>>
): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    const handler = routes[url];
    if (!handler) {
      return new Response('Not Found', { status: 404, statusText: 'Not Found' });
    }
    return handler();
  };
  return { fetch: fakeFetch, calls };
}

describe('tools/installer (fake fetch, no network)', () => {
  let tmpDataDir: string;
  let tmpBinDir: string;
  let originalEnv: string | undefined;

  beforeEach(() => {
    clearBinaryHashCacheForTesting();
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-tools-install-'));
    tmpBinDir = path.join(tmpDataDir, 'bin');

    originalEnv = process.env.NET_DOJO_DATA_DIR;
    process.env.NET_DOJO_DATA_DIR = tmpDataDir;
  });

  afterEach(() => {
    resetTestSeam();
    clearBinaryHashCacheForTesting();
    if (originalEnv !== undefined) {
      process.env.NET_DOJO_DATA_DIR = originalEnv;
    } else {
      delete process.env.NET_DOJO_DATA_DIR;
    }
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it('installs kind, kubectl and ttyd from lockfile URLs and resolver returns absolute paths', async () => {
    const kindPayload = Buffer.from('#!/bin/sh\necho kind\n');
    const kubectlPayload = Buffer.from('#!/bin/sh\necho kubectl\n');
    const ttydPayload = Buffer.from('#!/bin/sh\necho ttyd\n');

    const lock: ToolsLock = {
      tools: {
        kind: {
          'v0.33.0': {
            platforms: {
              'linux-amd64': {
                url: 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64',
                sha256: sha256Of(kindPayload),
                kind: 'binary',
              },
            },
          },
        },
        kubectl: {
          'v1.37.0': {
            platforms: {
              'linux-amd64': {
                url: 'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl',
                sha256: sha256Of(kubectlPayload),
                kind: 'binary',
              },
            },
          },
        },
        ttyd: {
          'v1.7.7': {
            platforms: {
              'linux-amd64': {
                url: 'https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64',
                sha256: sha256Of(ttydPayload),
                kind: 'binary',
              },
            },
          },
        },
      },
    };

    const { fetch: fakeFetch, calls } = makeFakeFetch({
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64': () =>
        new Response(new Uint8Array(kindPayload), { status: 200 }),
      'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl': () =>
        new Response(new Uint8Array(kubectlPayload), { status: 200 }),
      'https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64': () =>
        new Response(new Uint8Array(ttydPayload), { status: 200 }),
    });

    const results = await installAllTools({
      lock,
      platform: 'linux-amd64',
      fetch: fakeFetch,
    });

    expect(results).toHaveLength(3);
    expect(results.every((r) => r.downloaded)).toBe(true);
    expect(calls).toEqual([
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64',
      'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl',
      'https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64',
    ]);

    setTestToolsLock(lock);
    for (const [tool, version] of [
      ['kind', 'v0.33.0'],
      ['kubectl', 'v1.37.0'],
      ['ttyd', 'v1.7.7'],
    ] as const) {
      const resolved = toolPath(tool, version);
      expect(path.isAbsolute(resolved)).toBe(true);
      expect(resolved).toBe(path.join(tmpBinDir, `${tool}-${version}`));
      expect(fs.existsSync(resolved)).toBe(true);
      expect(fs.existsSync(`${resolved}.verified`)).toBe(true);
    }
  });

  it('rejects sha256 mismatch with TOOL_CHECKSUM_MISMATCH and writes nothing into .data/bin', async () => {
    const expectedPayload = Buffer.from('good-binary');
    const wrongPayload = Buffer.from('corrupted-or-malicious-binary');
    const lock: ToolsLock = {
      tools: {
        ttyd: {
          'v1.7.7': {
            platforms: {
              'linux-amd64': {
                url: 'https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64',
                sha256: sha256Of(expectedPayload),
                kind: 'binary',
              },
            },
          },
        },
      },
    };

    const { fetch: fakeFetch, calls } = makeFakeFetch({
      'https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64': () =>
        new Response(new Uint8Array(wrongPayload), { status: 200 }),
    });

    let caught: unknown;
    try {
      await installTool({
        tool: 'ttyd',
        version: 'v1.7.7',
        platform: 'linux-amd64',
        lock,
        fetch: fakeFetch,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ToolChecksumMismatchError);
    expect((caught as ToolChecksumMismatchError).code).toBe(ERROR_CODES.TOOL_CHECKSUM_MISMATCH);
    // Checksum mismatch is not retried
    expect(calls).toHaveLength(1);
    // Nothing written in .data/bin
    expect(fs.readdirSync(tmpBinDir)).toEqual([]);
  });

  it('does not download again when already installed with the right hash', async () => {
    const payload = Buffer.from('valid-kubectl-bytes');
    const lock: ToolsLock = {
      tools: {
        kubectl: {
          'v1.37.0': {
            platforms: {
              'linux-amd64': {
                url: 'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl',
                sha256: sha256Of(payload),
                kind: 'binary',
              },
            },
          },
        },
      },
    };

    const { fetch: fakeFetch, calls } = makeFakeFetch({
      'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl': () =>
        new Response(new Uint8Array(payload), { status: 200 }),
    });

    const first = await installTool({
      tool: 'kubectl',
      version: 'v1.37.0',
      platform: 'linux-amd64',
      lock,
      fetch: fakeFetch,
    });
    expect(first.downloaded).toBe(true);
    expect(calls).toHaveLength(1);

    const second = await installTool({
      tool: 'kubectl',
      version: 'v1.37.0',
      platform: 'linux-amd64',
      lock,
      fetch: fakeFetch,
    });
    expect(second.downloaded).toBe(false);
    expect(second.path).toBe(first.path);
    expect(calls).toHaveLength(1);
  });

  it('follows https redirects up to 5 hops and rejects http redirects', async () => {
    const payload = Buffer.from('redirected-kind-binary');
    const lock: ToolsLock = {
      tools: {
        kind: {
          'v0.33.0': {
            platforms: {
              'linux-amd64': {
                url: 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64',
                sha256: sha256Of(payload),
                kind: 'binary',
              },
            },
          },
        },
      },
    };

    const { fetch: validRedirectFetch } = makeFakeFetch({
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64': () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://objects.githubusercontent.com/kind-linux-amd64' },
        }),
      'https://objects.githubusercontent.com/kind-linux-amd64': () =>
        new Response(new Uint8Array(payload), { status: 200 }),
    });

    const res = await installTool({
      tool: 'kind',
      version: 'v0.33.0',
      platform: 'linux-amd64',
      lock,
      fetch: validRedirectFetch,
    });
    expect(res.downloaded).toBe(true);

    // Clean and test insecure redirect
    fs.rmSync(tmpBinDir, { recursive: true, force: true });
    const { fetch: httpRedirectFetch } = makeFakeFetch({
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64': () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://objects.githubusercontent.com/kind-linux-amd64' },
        }),
    });

    await expect(
      installTool({
        tool: 'kind',
        version: 'v0.33.0',
        platform: 'linux-amd64',
        lock,
        fetch: httpRedirectFetch,
      })
    ).rejects.toThrow(/insecure redirect/i);
  });

  it('aborts stalled download on stallTimeoutMs and leaves no temp files', async () => {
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

    const stallingFetch: typeof fetch = async (_input, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          init?.signal?.addEventListener('abort', () => {
            try {
              controller.error(init.signal?.reason ?? new Error('Aborted'));
            } catch {
              // ignore
            }
          });
        },
      });
      return new Response(stream, { status: 200 });
    };

    await expect(
      installTool({
        tool: 'kind',
        version: 'v0.33.0',
        platform: 'linux-amd64',
        lock,
        stallTimeoutMs: 50,
        fetch: stallingFetch,
      })
    ).rejects.toThrow(/stalled/i);

    expect(fs.readdirSync(tmpBinDir)).toEqual([]);
  });

  it('extracts tar.gz member and rejects memberSha256 mismatch with TOOL_CHECKSUM_MISMATCH', async () => {
    const memberBytes = Buffer.from('extracted-binary');
    const { archive, hash: archiveHash } = createTestTarGz('linux-amd64/tool', memberBytes);

    const badMemberLock: ToolsLock = {
      tools: {
        kind: {
          'v0.33.0': {
            platforms: {
              'linux-amd64': {
                url: 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind.tar.gz',
                sha256: archiveHash,
                kind: 'tar.gz',
                member: 'linux-amd64/tool',
                memberSha256: 'b'.repeat(64),
              },
            },
          },
        },
      },
    };

    const { fetch: fakeFetch } = makeFakeFetch({
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind.tar.gz': () =>
        new Response(new Uint8Array(archive), { status: 200 }),
    });

    let caught: unknown;
    try {
      await installTool({
        tool: 'kind',
        version: 'v0.33.0',
        platform: 'linux-amd64',
        lock: badMemberLock,
        fetch: fakeFetch,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ToolChecksumMismatchError);
    expect((caught as ToolChecksumMismatchError).code).toBe(ERROR_CODES.TOOL_CHECKSUM_MISMATCH);
    expect(fs.readdirSync(tmpBinDir)).toEqual([]);
  });
});
