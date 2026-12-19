import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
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

  it('rejects when writing temp file fails (bin dir not writable) and leaves no tool or marker', async () => {
    const payload = Buffer.from('kind-binary-bytes');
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

    const failingFetch: typeof fetch = async () => {
      fs.chmodSync(tmpBinDir, 0o500);
      return new Response(new Uint8Array(payload), { status: 200 });
    };

    await expect(
      installTool({
        tool: 'kind',
        version: 'v0.33.0',
        platform: 'linux-amd64',
        lock,
        fetch: failingFetch,
      })
    ).rejects.toThrow();

    fs.chmodSync(tmpBinDir, 0o700);
    expect(fs.readdirSync(tmpBinDir)).toEqual([]);
  });

  it('reinstalls when existing binary has same size but corrupted bytes', async () => {
    const goodPayload = Buffer.from('good-kubectl-bytes');
    const badPayload = Buffer.from('bad!-kubectl-bytes');
    expect(badPayload.length).toBe(goodPayload.length);

    const lock: ToolsLock = {
      tools: {
        kubectl: {
          'v1.37.0': {
            platforms: {
              'linux-amd64': {
                url: 'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl',
                sha256: sha256Of(goodPayload),
                kind: 'binary',
              },
            },
          },
        },
      },
    };

    const { fetch: fakeFetch, calls } = makeFakeFetch({
      'https://dl.k8s.io/release/v1.37.0/bin/linux/amd64/kubectl': () =>
        new Response(new Uint8Array(goodPayload), { status: 200 }),
    });

    const first = await installTool({
      tool: 'kubectl',
      version: 'v1.37.0',
      platform: 'linux-amd64',
      lock,
      fetch: fakeFetch,
    });
    expect(first.downloaded).toBe(true);

    // Corrupt installed binary in-place with identical length
    fs.writeFileSync(first.path, badPayload, { mode: 0o755 });

    const second = await installTool({
      tool: 'kubectl',
      version: 'v1.37.0',
      platform: 'linux-amd64',
      lock,
      fetch: fakeFetch,
    });
    expect(second.downloaded).toBe(true);
    expect(calls).toHaveLength(2);
    expect(fs.readFileSync(first.path)).toEqual(goodPayload);
  });

  it('aborts slow-drip download on overallTimeoutMs even when chunks arrive before stallTimeoutMs', async () => {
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

    let timer: NodeJS.Timeout | undefined;
    const slowDripFetch: typeof fetch = async (_input, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          timer = setInterval(() => {
            try {
              controller.enqueue(new Uint8Array([1]));
            } catch {
              if (timer) clearInterval(timer);
            }
          }, 15);
          init?.signal?.addEventListener('abort', () => {
            if (timer) clearInterval(timer);
            try {
              controller.error(init.signal?.reason ?? new Error('Aborted'));
            } catch {
              // ignore
            }
          });
        },
        cancel() {
          if (timer) clearInterval(timer);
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
        stallTimeoutMs: 5000,
        overallTimeoutMs: 50,
        fetch: slowDripFetch,
      })
    ).rejects.toThrow(/timed out|aborted|deadline/i);

    if (timer) clearInterval(timer);
    expect(fs.readdirSync(tmpBinDir)).toEqual([]);
  });

  it('refuses to install when bin directory is a symlink', async () => {
    const payload = Buffer.from('kind-binary-bytes');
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

    const realTarget = path.join(tmpDataDir, 'symlink-target');
    fs.mkdirSync(realTarget, { recursive: true, mode: 0o700 });
    fs.symlinkSync(realTarget, tmpBinDir);

    const { fetch: fakeFetch, calls } = makeFakeFetch({
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64': () =>
        new Response(new Uint8Array(payload), { status: 200 }),
    });

    await expect(
      installTool({
        tool: 'kind',
        version: 'v0.33.0',
        platform: 'linux-amd64',
        lock,
        fetch: fakeFetch,
      })
    ).rejects.toThrow(/symbolic link/i);

    expect(calls).toHaveLength(0);
    expect(fs.readdirSync(realTarget)).toEqual([]);
  });

  it('does not retry insecure http redirect (calls fetch only once)', async () => {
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

    const { fetch: httpRedirectFetch, calls } = makeFakeFetch({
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

    expect(calls).toHaveLength(1);
  });

  it('does not retry HTTP 4xx responses (calls fetch only once)', async () => {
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

    const { fetch: notFoundFetch, calls } = makeFakeFetch({
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64': () =>
        new Response('Not Found', { status: 404, statusText: 'Not Found' }),
    });

    await expect(
      installTool({
        tool: 'kind',
        version: 'v0.33.0',
        platform: 'linux-amd64',
        lock,
        fetch: notFoundFetch,
      })
    ).rejects.toThrow(/HTTP 404/);

    expect(calls).toHaveLength(1);
  });

  it('retries HTTP 408 and 429 responses', async () => {
    const payload = Buffer.from('retry-ok-binary');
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

    const statuses = [408, 429];
    let attempt = 0;
    const retryFetch: typeof fetch = async () => {
      const status = statuses[attempt++];
      if (status !== undefined) {
        return new Response('Retry me', { status, statusText: 'Retry' });
      }
      return new Response(new Uint8Array(payload), { status: 200 });
    };

    const res = await installTool({
      tool: 'kind',
      version: 'v0.33.0',
      platform: 'linux-amd64',
      lock,
      fetch: retryFetch,
    });
    expect(res.downloaded).toBe(true);
    expect(attempt).toBe(3);
  });

  it('shares one overallTimeoutMs deadline across retry attempts', async () => {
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

    let fetchCount = 0;
    const failing500Fetch: typeof fetch = async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 80));
      return new Response('Server Error', { status: 500, statusText: 'Internal Server Error' });
    };

    await expect(
      installTool({
        tool: 'kind',
        version: 'v0.33.0',
        platform: 'linux-amd64',
        lock,
        overallTimeoutMs: 60,
        fetch: failing500Fetch,
      })
    ).rejects.toThrow(/overall timeout deadline/i);

    expect(fetchCount).toBe(1);
  });

  it('cleans up temp file when write fails mid-stream (not only at open)', async () => {
    const payload = Buffer.from('kind-binary-bytes-mid-stream');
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

    const writeSpy = vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (filePath) => {
      // Simulate partial write before ENOSPC error
      fs.writeFileSync(filePath as fs.PathLike, Buffer.from('partial'));
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    });

    const { fetch: okFetch } = makeFakeFetch({
      'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64': () =>
        new Response(new Uint8Array(payload), { status: 200 }),
    });

    try {
      await expect(
        installTool({
          tool: 'kind',
          version: 'v0.33.0',
          platform: 'linux-amd64',
          lock,
          fetch: okFetch,
        })
      ).rejects.toThrow(/ENOSPC/);
      expect(fs.readdirSync(tmpBinDir)).toEqual([]);
    } finally {
      writeSpy.mockRestore();
    }
  });
});
