import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Check as CheckSchema } from '@net-dojo/shared';
import { loadImagesLock } from '../../apps/api/src/env/k8s.js';
import { createDindRunner, createDockerNodeRunner, evaluateChecks } from '../../apps/api/src/labs/evaluator/index.js';
import { TestSandbox, run, skipDocker, testName } from './helpers/sandbox.js';

const DROP_ALL_CAPS = [
  '--cap-drop',
  'ALL',
  ...[
    'NET_ADMIN',
    'SYS_ADMIN',
    'NET_RAW',
    'NET_BIND_SERVICE',
    'SETPCAP',
    'SETUID',
    'SETGID',
    'CHOWN',
    'DAC_OVERRIDE',
    'FOWNER',
    'KILL',
    'SYS_CHROOT',
  ].flatMap((c) => ['--cap-add', c]),
  '--security-opt',
  'no-new-privileges',
];

describe.skipIf(skipDocker)('evaluator integration (real sandbox)', () => {
  let box: TestSandbox;

  beforeAll(async () => {
    box = await TestSandbox.start('eval', DROP_ALL_CAPS);
    for (const argv of [
      ['/usr/sbin/ip', 'netns', 'add', 'client'],
      ['/usr/sbin/ip', 'netns', 'add', 'server'],
      ['/usr/sbin/ip', 'link', 'add', 'eth0', 'netns', 'client', 'type', 'veth', 'peer', 'name', 'eth0', 'netns', 'server'],
      ['/usr/sbin/ip', '-n', 'client', 'addr', 'add', '10.9.0.1/24', 'dev', 'eth0'],
      ['/usr/sbin/ip', '-n', 'server', 'addr', 'add', '10.9.0.2/24', 'dev', 'eth0'],
      ['/usr/sbin/ip', '-n', 'client', 'link', 'set', 'eth0', 'up'],
      ['/usr/sbin/ip', '-n', 'server', 'link', 'set', 'eth0', 'up'],
      ['/usr/sbin/ip', '-n', 'client', 'link', 'set', 'lo', 'up'],
      ['/usr/sbin/ip', '-n', 'server', 'link', 'set', 'lo', 'up'],
      ['/usr/sbin/ip', '-n', 'client', 'route', 'add', '10.99.0.0/24', 'via', '10.9.0.2', 'dev', 'eth0'],
    ]) {
      const res = await box.exec(argv);
      if (res.code !== 0) throw new Error(`Setup failed (${argv.join(' ')}): ${res.stderr}`);
    }

    // Start dnsmasq and a minimal HTTP responder inside `server` via node-shell (detached).
    const prepHttp = await box.exec([
      '/usr/local/bin/node-shell',
      'server',
      '/bin/bash',
      '-c',
      'mkdir -p /srv/lab/server && printf "HTTP/1.1 200 OK\\r\\nContent-Length: 5\\r\\nConnection: close\\r\\n\\r\\nhello" > /srv/lab/server/resp.http',
    ]);
    if (prepHttp.code !== 0) {
      throw new Error(`HTTP fixture prep failed: ${prepHttp.stderr}`);
    }

    const startServices = await box.exec(
      [
        '/usr/local/bin/node-shell',
        'server',
        '/bin/bash',
        '-c',
        [
          '/usr/sbin/dnsmasq --keep-in-foreground --user=root --pid-file= --bind-interfaces --no-resolv --no-hosts --port=53 --listen-address=10.9.0.2 --address=/web.lab.test/10.9.0.2 &',
          '/usr/bin/socat TCP-LISTEN:8080,bind=10.9.0.2,fork,reuseaddr SYSTEM:"cat /srv/lab/server/resp.http" &',
        ].join('\n'),
      ],
      ['-d'],
    );
    if (startServices.code !== 0) {
      throw new Error(`Service start failed: ${startServices.stderr}`);
    }
  });

  afterAll(async () => {
    if (box) await box.remove();
  });

  it('evaluates all five check types against a real two-node sandbox', async () => {
    const runner = createDockerNodeRunner(box.name);
    const checks = [
      CheckSchema.parse({
        id: 'exec-ip',
        description: 'client has 10.9.0.1',
        type: 'exec-output',
        node: 'client',
        argv: ['/usr/sbin/ip', '-4', '-o', 'addr', 'show', 'dev', 'eth0'],
        contains: '10.9.0.1/24',
        retryMs: 0,
      }),
      CheckSchema.parse({
        id: 'icmp-ok',
        description: 'client pings server',
        type: 'reachable',
        from: 'client',
        to: '10.9.0.2',
        proto: 'icmp',
        expect: 'reachable',
        retryMs: 0,
      }),
      CheckSchema.parse({
        id: 'tcp-refused',
        description: 'closed port 8099 is refused',
        type: 'reachable',
        from: 'client',
        to: '10.9.0.2',
        proto: 'tcp',
        port: 8099,
        expect: 'refused',
        retryMs: 0,
      }),
      CheckSchema.parse({
        id: 'dns-ok',
        description: 'dnsmasq resolves web.lab.test',
        type: 'dns-answer',
        from: 'client',
        name: 'web.lab.test',
        rtype: 'A',
        server: '10.9.0.2',
        expect: ['10.9.0.2'],
        retryMs: 3000,
      }),
      CheckSchema.parse({
        id: 'http-ok',
        description: 'http server returns 200 hello',
        type: 'http',
        from: 'client',
        url: 'http://10.9.0.2:8080/',
        status: 200,
        bodyContains: 'hello',
        retryMs: 3000,
      }),
      CheckSchema.parse({
        id: 'route-ok',
        description: 'route to 10.99.0.5 via 10.9.0.2 dev eth0',
        type: 'route-via',
        from: 'client',
        to: '10.99.0.5',
        via: '10.9.0.2',
        dev: 'eth0',
        retryMs: 0,
      }),
    ];

    const res = await evaluateChecks(checks, runner);
    expect(res.checks.map((c) => [c.id, c.passed, c.message])).toEqual([
      ['exec-ip', true, expect.any(String)],
      ['icmp-ok', true, expect.any(String)],
      ['tcp-refused', true, expect.any(String)],
      ['dns-ok', true, expect.any(String)],
      ['http-ok', true, expect.any(String)],
      ['route-ok', true, expect.any(String)],
    ]);
    expect(res.allPassed).toBe(true);
  });

  it('fails negative icmp (unrouted) and dns cases, and kills timed-out sandbox processes', async () => {
    const runner = createDockerNodeRunner(box.name);
    const negChecks = [
      CheckSchema.parse({
        id: 'icmp-unrouted-timeout',
        description: 'unrouted address must not count as timeout',
        type: 'reachable',
        from: 'client',
        to: '192.0.2.99',
        proto: 'icmp',
        expect: 'timeout',
        retryMs: 0,
      }),
      CheckSchema.parse({
        id: 'dns-wrong',
        description: 'wrong dns answer fails',
        type: 'dns-answer',
        from: 'client',
        name: 'web.lab.test',
        rtype: 'A',
        server: '10.9.0.2',
        expect: ['10.9.0.99'],
        retryMs: 0,
      }),
      CheckSchema.parse({
        id: 'exec-timeout',
        description: 'sleep 300 times out and is killed',
        type: 'exec-output',
        node: 'client',
        argv: ['/usr/bin/sleep', '300'],
        equals: '',
        timeoutMs: 1000,
        retryMs: 0,
      }),
    ];

    const res = await evaluateChecks(negChecks, runner);
    expect(res.allPassed).toBe(false);
    expect(res.checks[0]?.passed).toBe(false);
    expect(res.checks[0]?.error).toBeUndefined();
    expect(res.checks[1]?.passed).toBe(false);
    expect(res.checks[2]?.passed).toBe(false);
    expect(res.checks[2]?.error).toBe(true);

    // Assert no `sleep 300` process is left inside the container (PID 1 is `sleep infinity`).
    const pgrep = await box.exec(['/usr/bin/pgrep', '-af', 'sleep 300']);
    expect(pgrep.code).not.toBe(0);
    expect(pgrep.stdout.trim()).toBe('');
  });
});

describe.skipIf(skipDocker)('evaluator container target without /usr/bin/timeout (AC7)', () => {
  const containerName = testName('eval-notimeout');

  beforeAll(async () => {
    const busybox = loadImagesLock().busybox;
    expect(busybox).toBeDefined();
    const res = await run('docker', [
      'run',
      '-d',
      '--rm',
      '--network',
      'none',
      '--name',
      containerName,
      `${busybox!.ref}@${busybox!.digest}`,
      'sleep',
      '120',
    ]);
    expect(res.code, res.stderr).toBe(0);
  }, 60_000);

  afterAll(async () => {
    await run('docker', ['rm', '-f', containerName]).catch(() => {});
  }, 30_000);

  it('handles missing /usr/bin/timeout (exit 126/127) and falls back cleanly', async () => {
    const probe = await run('docker', ['exec', containerName, '/usr/bin/timeout', '-s', 'KILL', '5', '/bin/true']);
    expect([126, 127]).toContain(probe.code);

    const runner = createDindRunner(containerName);
    const res = await runner('dind', ['/bin/echo', 'fallback-ok'], { timeoutMs: 5000 });
    expect(res.code).toBe(0);
    expect(res.stdout).toBe('fallback-ok\n');
  });
});
