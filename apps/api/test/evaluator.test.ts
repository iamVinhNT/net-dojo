import { afterEach, describe, expect, it, vi } from 'vitest';
import { Check as CheckSchema, type Check } from '@net-dojo/shared';
import {
  buildCheckCommand,
  createDockerNodeRunner,
  evaluateCheck,
  evaluateChecks,
  type NodeRunner,
} from '../src/labs/evaluator/index.js';
import { ForeignNameError, ProcessError, resetDockerRunner, setDockerRunner } from '../src/docker/index.js';

function parseCheck(raw: unknown): Check {
  return CheckSchema.parse(raw);
}

describe('evaluator: buildCheckCommand & argv safety', () => {
  const sampleChecks: Check[] = [
    parseCheck({
      id: 'c-exec',
      description: 'check hostname',
      type: 'exec-output',
      node: 'client',
      argv: ['/usr/bin/hostname'],
      equals: 'client',
    }),
    parseCheck({
      id: 'c-icmp',
      description: 'ping server',
      type: 'reachable',
      from: 'client',
      to: '10.0.0.2',
      proto: 'icmp',
      expect: 'reachable',
      timeoutMs: 2500,
    }),
    parseCheck({
      id: 'c-tcp',
      description: 'tcp port 80',
      type: 'reachable',
      from: 'client',
      to: 'web.lab.test',
      proto: 'tcp',
      port: 80,
      expect: 'refused',
      timeoutMs: 2000,
    }),
    parseCheck({
      id: 'c-dns',
      description: 'dns lookup',
      type: 'dns-answer',
      from: 'client',
      name: 'web.lab.test',
      rtype: 'A',
      server: '10.0.0.53',
      expect: ['10.0.0.10'],
      timeoutMs: 3000,
    }),
    parseCheck({
      id: 'c-http',
      description: 'http get',
      type: 'http',
      from: 'client',
      url: 'http://10.0.0.10:80/health',
      status: 200,
      timeoutMs: 3000,
    }),
    parseCheck({
      id: 'c-route',
      description: 'route check',
      type: 'route-via',
      from: 'client',
      to: '10.1.0.5',
      via: '10.0.0.1',
      dev: 'eth0',
    }),
  ];

  it('builds fixed argv from check fields and constants only, with no shell', () => {
    const allowedFixed = new Set([
      '/usr/bin/ping',
      '-c',
      '1',
      '-W',
      '/usr/bin/nc',
      '-z',
      '-v',
      '-w',
      '/usr/bin/dig',
      '+short',
      '+tries=1',
      '/usr/bin/curl',
      '-sS',
      '--max-time',
      '-o',
      '-',
      '--write-out',
      '\\n%{http_code}',
      '--',
      '/usr/sbin/ip',
      '-j',
      'route',
      'get',
    ]);
    const shellTokens = new Set(['sh', 'bash', '/bin/sh', '/bin/bash']);

    for (const check of sampleChecks) {
      const cmd = buildCheckCommand(check);
      if (check.type === 'exec-output') {
        expect(cmd.argv).toEqual(check.argv);
        continue;
      }

      const waitSec = String(Math.max(1, Math.ceil(check.timeoutMs / 1000)));
      const fromCheck = new Set<string>([waitSec, `+time=${waitSec}`]);
      if ('to' in check) fromCheck.add(check.to);
      if ('port' in check && check.port !== undefined) fromCheck.add(String(check.port));
      if ('name' in check) fromCheck.add(check.name);
      if ('rtype' in check) fromCheck.add(check.rtype);
      if ('server' in check && check.server !== undefined) fromCheck.add(`@${check.server}`);
      if ('url' in check) fromCheck.add(new URL(check.url).href);

      for (const arg of cmd.argv) {
        expect(shellTokens.has(arg)).toBe(false);
        expect(allowedFixed.has(arg) || fromCheck.has(arg)).toBe(true);
      }
      if (cmd.argv.includes('-c')) {
        expect(cmd.argv[0]).toBe('/usr/bin/ping');
      }
    }
  });

  it('normalizes http URL via new URL(url).href', () => {
    const check = parseCheck({
      id: 'http-norm',
      description: 'normalized url',
      type: 'http',
      from: 'client',
      url: 'http://10.0.0.10:80/api',
      status: 200,
    });
    const cmd = buildCheckCommand(check);
    expect(cmd.argv.at(-1)).toBe('http://10.0.0.10/api');
  });
});

describe('evaluator: check types', () => {
  it('exec-output supports equals, contains, regex on trimmed stdout and fails on non-zero exit', async () => {
    const eqCheck = parseCheck({
      id: 'e1',
      description: 'equals',
      type: 'exec-output',
      node: 'r1',
      argv: ['/usr/sbin/sysctl', '-n', 'net.ipv4.ip_forward'],
      equals: '1',
      retryMs: 0,
    });
    const passRunner: NodeRunner = async () => ({ code: 0, stdout: '  1 \n', stderr: '' });
    expect((await evaluateCheck(eqCheck, passRunner)).passed).toBe(true);

    const failRunner: NodeRunner = async () => ({ code: 0, stdout: '0\n', stderr: '' });
    expect((await evaluateCheck(eqCheck, failRunner)).passed).toBe(false);

    const containsCheck = parseCheck({
      id: 'e2',
      description: 'contains',
      type: 'exec-output',
      node: 'r1',
      argv: ['/usr/sbin/ip', 'link'],
      contains: 'eth0',
      retryMs: 0,
    });
    expect(
      (await evaluateCheck(containsCheck, async () => ({ code: 0, stdout: '2: eth0: <UP>\n', stderr: '' }))).passed,
    ).toBe(true);
    expect(
      (await evaluateCheck(containsCheck, async () => ({ code: 0, stdout: '1: lo:\n', stderr: '' }))).passed,
    ).toBe(false);

    const regexCheck = parseCheck({
      id: 'e3',
      description: 'regex',
      type: 'exec-output',
      node: 'r1',
      argv: ['/usr/bin/id'],
      regex: '^uid=\\d+',
      retryMs: 0,
    });
    expect(
      (await evaluateCheck(regexCheck, async () => ({ code: 0, stdout: 'uid=0(root)\n', stderr: '' }))).passed,
    ).toBe(true);
    expect(
      (await evaluateCheck(regexCheck, async () => ({ code: 1, stdout: 'uid=0(root)\n', stderr: 'err' }))).passed,
    ).toBe(false);
  });

  it('reachable handles icmp and tcp (reachable, refused, timeout)', async () => {
    const icmp = parseCheck({
      id: 'r-icmp',
      description: 'icmp',
      type: 'reachable',
      from: 'c1',
      to: '10.0.0.2',
      proto: 'icmp',
      expect: 'reachable',
      retryMs: 0,
    });
    expect((await evaluateCheck(icmp, async () => ({ code: 0, stdout: '', stderr: '' }))).passed).toBe(true);
    expect((await evaluateCheck(icmp, async () => ({ code: 1, stdout: '', stderr: '' }))).passed).toBe(false);

    const tcpRefused = parseCheck({
      id: 'r-refused',
      description: 'tcp refused',
      type: 'reachable',
      from: 'c1',
      to: '10.0.0.2',
      proto: 'tcp',
      port: 8080,
      expect: 'refused',
      retryMs: 0,
    });
    const refusedOut = 'nc: connect to 10.0.0.2 port 8080 (tcp) failed: Connection refused\n';
    const timeoutOut = 'nc: connect to 10.0.0.2 port 8080 (tcp) timed out: Operation now in progress\n';
    const unreachOut = 'nc: connect to 10.0.0.2 port 8080 (tcp) failed: Network is unreachable\n';

    expect((await evaluateCheck(tcpRefused, async () => ({ code: 1, stdout: '', stderr: refusedOut }))).passed).toBe(true);
    expect((await evaluateCheck(tcpRefused, async () => ({ code: 1, stdout: '', stderr: timeoutOut }))).passed).toBe(false);
    expect((await evaluateCheck(tcpRefused, async () => ({ code: 0, stdout: '', stderr: '' }))).passed).toBe(false);

    const tcpTimeout = parseCheck({ ...tcpRefused, id: 'r-timeout', expect: 'timeout' });
    expect((await evaluateCheck(tcpTimeout, async () => ({ code: 1, stdout: '', stderr: timeoutOut }))).passed).toBe(true);
    expect((await evaluateCheck(tcpTimeout, async () => ({ code: 1, stdout: '', stderr: refusedOut }))).passed).toBe(false);
    expect((await evaluateCheck(tcpTimeout, async () => ({ code: 1, stdout: '', stderr: unreachOut }))).passed).toBe(false);
  });

  it('dns-answer compares order-insensitively with trailing-dot normalization and empty expect', async () => {
    const dns = parseCheck({
      id: 'd1',
      description: 'dns A',
      type: 'dns-answer',
      from: 'c1',
      name: 'web.lab.test',
      rtype: 'CNAME',
      server: '10.0.0.53',
      expect: ['app.lab.test', 'backup.lab.test.'],
      retryMs: 0,
    });
    const passRes = await evaluateCheck(dns, async (_node, argv) => {
      expect(argv).toContain('@10.0.0.53');
      return { code: 0, stdout: 'backup.lab.test.\napp.lab.test.\n', stderr: '' };
    });
    expect(passRes.passed).toBe(true);

    const failRes = await evaluateCheck(dns, async () => ({
      code: 0,
      stdout: 'app.lab.test.\n',
      stderr: '',
    }));
    expect(failRes.passed).toBe(false);

    const emptyDns = parseCheck({
      id: 'd2',
      description: 'no answer',
      type: 'dns-answer',
      from: 'c1',
      name: 'missing.lab.test',
      rtype: 'A',
      expect: [],
      retryMs: 0,
    });
    expect((await evaluateCheck(emptyDns, async () => ({ code: 0, stdout: '\n', stderr: '' }))).passed).toBe(true);
    expect((await evaluateCheck(emptyDns, async () => ({ code: 0, stdout: '10.0.0.9\n', stderr: '' }))).passed).toBe(false);
  });

  it('http checks status and bodyContains', async () => {
    const http = parseCheck({
      id: 'h1',
      description: 'http',
      type: 'http',
      from: 'c1',
      url: 'http://10.0.0.10/status',
      status: 200,
      bodyContains: 'healthy',
      retryMs: 0,
    });
    expect(
      (await evaluateCheck(http, async () => ({ code: 0, stdout: '{"ok":true,"state":"healthy"}\n200', stderr: '' })))
        .passed,
    ).toBe(true);
    expect(
      (await evaluateCheck(http, async () => ({ code: 0, stdout: 'healthy\n503', stderr: '' }))).passed,
    ).toBe(false);
    expect(
      (await evaluateCheck(http, async () => ({ code: 0, stdout: 'degraded\n200', stderr: '' }))).passed,
    ).toBe(false);
    expect(
      (await evaluateCheck(http, async () => ({ code: 28, stdout: '', stderr: 'timed out' }))).passed,
    ).toBe(false);
  });

  it('route-via checks gateway (via) and dev from ip -j route get', async () => {
    const route = parseCheck({
      id: 'rt1',
      description: 'route',
      type: 'route-via',
      from: 'c1',
      to: '10.2.0.5',
      via: '10.0.0.1',
      dev: 'eth0',
      retryMs: 0,
    });
    const goodJson = JSON.stringify([{ dst: '10.2.0.5', gateway: '10.0.0.1', dev: 'eth0' }]);
    const wrongVia = JSON.stringify([{ dst: '10.2.0.5', gateway: '10.0.0.2', dev: 'eth0' }]);
    const wrongDev = JSON.stringify([{ dst: '10.2.0.5', gateway: '10.0.0.1', dev: 'eth1' }]);

    expect((await evaluateCheck(route, async () => ({ code: 0, stdout: goodJson, stderr: '' }))).passed).toBe(true);
    expect((await evaluateCheck(route, async () => ({ code: 0, stdout: wrongVia, stderr: '' }))).passed).toBe(false);
    expect((await evaluateCheck(route, async () => ({ code: 0, stdout: wrongDev, stderr: '' }))).passed).toBe(false);
    expect((await evaluateCheck(route, async () => ({ code: 2, stdout: '', stderr: 'Network is unreachable' }))).passed).toBe(false);
  });

  it('uses failMessage on check failure but not on pass', async () => {
    const check = parseCheck({
      id: 'fm1',
      description: 'fail msg',
      failMessage: 'Router is missing the default route',
      type: 'route-via',
      from: 'c1',
      to: '10.2.0.5',
      dev: 'eth0',
      retryMs: 0,
    });
    const failed = await evaluateCheck(check, async () => ({ code: 2, stdout: '', stderr: '' }));
    expect(failed.passed).toBe(false);
    expect(failed.message).toBe('Router is missing the default route');
  });
});

describe('evaluator: retry window and infra errors', () => {
  afterEach(() => {
    vi.useRealTimers();
    resetDockerRunner();
  });

  it('retries until retryMs deadline and stops', async () => {
    vi.useFakeTimers();
    const check = parseCheck({
      id: 'retry-fail',
      description: 'retry until deadline',
      type: 'exec-output',
      node: 'c1',
      argv: ['/bin/cat', '/srv/lab/c1/flag'],
      equals: 'ok',
      retryMs: 1200,
    });
    let calls = 0;
    const runner: NodeRunner = async () => {
      calls++;
      return { code: 0, stdout: 'no', stderr: '' };
    };

    const promise = evaluateCheck(check, runner, { retryIntervalMs: 500 });
    await vi.runAllTimersAsync();
    const res = await promise;

    expect(res.passed).toBe(false);
    expect(calls).toBe(4); // t=0, 500, 1000, 1200
  });

  it('stops retrying immediately when a check passes', async () => {
    vi.useFakeTimers();
    const check = parseCheck({
      id: 'retry-pass',
      description: 'pass on 2nd try',
      type: 'exec-output',
      node: 'c1',
      argv: ['/bin/cat', '/srv/lab/c1/flag'],
      equals: 'ok',
      retryMs: 5000,
    });
    let calls = 0;
    const runner: NodeRunner = async () => {
      calls++;
      return { code: 0, stdout: calls >= 2 ? 'ok' : 'wait', stderr: '' };
    };

    const promise = evaluateCheck(check, runner, { retryIntervalMs: 500 });
    await vi.runAllTimersAsync();
    const res = await promise;

    expect(res.passed).toBe(true);
    expect(calls).toBe(2);
  });

  it('disables retries when disableRetries is true', async () => {
    const check = parseCheck({
      id: 'no-retry',
      description: 'no retry',
      type: 'exec-output',
      node: 'c1',
      argv: ['/bin/echo', 'no'],
      equals: 'yes',
      retryMs: 5000,
    });
    let calls = 0;
    const res = await evaluateCheck(
      check,
      async () => {
        calls++;
        return { code: 0, stdout: 'no', stderr: '' };
      },
      { disableRetries: true },
    );
    expect(res.passed).toBe(false);
    expect(calls).toBe(1);
  });

  it('marks node-shell exit 64/65 and runner exceptions as infra errors without retrying', async () => {
    const check = parseCheck({
      id: 'infra1',
      description: 'infra',
      failMessage: 'Should not override infra error',
      type: 'exec-output',
      node: 'c1',
      argv: ['/bin/echo', 'ok'],
      equals: 'ok',
      retryMs: 5000,
    });

    for (const code of [64, 65]) {
      let calls = 0;
      const res = await evaluateCheck(check, async () => {
        calls++;
        return { code, stdout: '', stderr: 'node-shell error' };
      });
      expect(res.passed).toBe(false);
      expect(res.error).toBe(true);
      expect(res.message).toContain('could not run');
      expect(calls).toBe(1);
    }

    const thrown = await evaluateCheck(check, async () => {
      throw new Error('Check runner timed out');
    });
    expect(thrown.passed).toBe(false);
    expect(thrown.error).toBe(true);
    expect(thrown.message).toContain('Check runner timed out');
  });

  it('evaluateChecks runs sequentially in order and sets allPassed=false on any fail or error', async () => {
    const checks: Check[] = [
      parseCheck({
        id: 'first',
        description: 'first',
        type: 'exec-output',
        node: 'n1',
        argv: ['/bin/echo', 'a'],
        equals: 'a',
        retryMs: 0,
      }),
      parseCheck({
        id: 'second',
        description: 'second',
        type: 'exec-output',
        node: 'n2',
        argv: ['/bin/echo', 'b'],
        equals: 'b',
        retryMs: 0,
      }),
    ];
    const order: string[] = [];
    const evalRes = await evaluateChecks(checks, async (node) => {
      order.push(node);
      return { code: 0, stdout: node === 'n1' ? 'a' : 'wrong', stderr: '' };
    });

    expect(order).toEqual(['n1', 'n2']);
    expect(evalRes.allPassed).toBe(false);
    expect(evalRes.checks.map((c) => [c.id, c.passed])).toEqual([
      ['first', true],
      ['second', false],
    ]);
  });

  it('createDockerNodeRunner invokes docker exec node-shell and enforces owned container names', async () => {
    expect(() => createDockerNodeRunner('evil-container')).toThrow(ForeignNameError);

    const calls: Array<{ cmd: string; args: string[] }> = [];
    setDockerRunner(async (cmd, args) => {
      calls.push({ cmd, args });
      return { exitCode: 0, stdout: 'ok\n', stderr: '' };
    });

    const runner = createDockerNodeRunner('net-dojo-sandbox');
    const out = await runner('client', ['/usr/bin/id'], { timeoutMs: 3000 });
    expect(out).toEqual({ code: 0, stdout: 'ok\n', stderr: '' });
    expect(calls[0]?.args).toEqual([
      '--context',
      'default',
      'exec',
      'net-dojo-sandbox',
      '/usr/local/bin/node-shell',
      'client',
      '/usr/bin/id',
    ]);

    setDockerRunner(async () => {
      throw new ProcessError('docker timed out', 1, '', '', 'SIGTERM', true);
    });
    await expect(runner('client', ['/usr/bin/id'], { timeoutMs: 100 })).rejects.toThrow('timed out');

    setDockerRunner(async () => {
      throw new ProcessError('ping failed', 1, '', '100% packet loss');
    });
    await expect(runner('client', ['/usr/bin/ping'], { timeoutMs: 100 })).resolves.toEqual({
      code: 1,
      stdout: '',
      stderr: '100% packet loss',
    });
  });
});
