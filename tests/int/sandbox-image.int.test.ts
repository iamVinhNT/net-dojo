import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TestSandbox, skipDocker } from './helpers/sandbox.js';

// Plan phase 4 stage A, Task 1: node-shell and the sandbox image (PRD AC6, AC16, AC17; probes of
// spike S1b and of security review round 3). Needs Docker and `npm run sandbox:build`.

const DEFAULT_CAPS = ['--cap-add', 'NET_ADMIN', '--cap-add', 'SYS_ADMIN'];
// Review round 3 follow-up: Docker's default set minus MKNOD, AUDIT_WRITE, FSETID, SYS_CHROOT, SETFCAP,
// plus NET_ADMIN and SYS_ADMIN, with no-new-privileges.
const DROP_ALL_CAPS = [
  '--cap-drop', 'ALL',
  ...['NET_ADMIN', 'SYS_ADMIN', 'SETPCAP', 'NET_RAW', 'NET_BIND_SERVICE', 'SETUID', 'SETGID', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'KILL']
    .flatMap((c) => ['--cap-add', c]),
  '--security-opt', 'no-new-privileges',
];

describe.skipIf(skipDocker).each([
  { label: 'D1 caps', caps: DEFAULT_CAPS },
  { label: 'cap-drop ALL + no-new-privileges', caps: DROP_ALL_CAPS },
])('sandbox image with $label', ({ label, caps }) => {
  let box: TestSandbox;
  let swappiness: string;

  beforeAll(async () => {
    box = await TestSandbox.start(label.startsWith('D1') ? 'img-d1' : 'img-drop', caps);
    // Setup as the API does it: two nodes joined by a veth created straight into both namespaces.
    for (const argv of [
      ['/usr/sbin/ip', 'netns', 'add', 'n1'],
      ['/usr/sbin/ip', 'netns', 'add', 'n2'],
      ['/usr/sbin/ip', 'link', 'add', 'eth0', 'netns', 'n1', 'type', 'veth', 'peer', 'name', 'eth0', 'netns', 'n2'],
      ['/usr/sbin/ip', '-n', 'n1', 'addr', 'add', '10.9.0.1/24', 'dev', 'eth0'],
      ['/usr/sbin/ip', '-n', 'n2', 'addr', 'add', '10.9.0.2/24', 'dev', 'eth0'],
      ['/usr/sbin/ip', '-n', 'n1', 'link', 'set', 'eth0', 'up'],
      ['/usr/sbin/ip', '-n', 'n2', 'link', 'set', 'eth0', 'up'],
      ['/usr/sbin/ip', '-n', 'n1', 'link', 'set', 'lo', 'up'],
      ['/usr/bin/mkdir', '-p', '/srv/lab/n1', '/srv/lab/n2'],
    ]) {
      const res = await box.exec(argv);
      expect(res.code, `${argv.join(' ')}: ${res.stderr}`).toBe(0);
    }
    swappiness = (await box.exec(['/usr/bin/cat', '/proc/sys/vm/swappiness'])).stdout.trim();
  }, 120_000);

  afterAll(async () => {
    // The host-global sysctl must be unchanged after every probe.
    const after = (await box.exec(['/usr/bin/cat', '/proc/sys/vm/swappiness'])).stdout.trim();
    await box.remove();
    expect(after).toBe(swappiness);
  });

  describe('what the learner can do in a node', () => {
    it('lands in the right namespace (ip netns identify)', async () => {
      const res = await box.shell('n1', 'ip netns identify');
      expect(res.stdout.trim()).toBe('n1');
    });

    it('reaches the other node over the veth (ping needs NET_RAW)', async () => {
      const res = await box.shell('n1', 'ping -c1 -W2 10.9.0.2');
      expect(res.code, res.stderr).toBe(0);
    });

    it('writes its own node sysctl without changing the container root namespace', async () => {
      const root = (await box.exec(['/usr/bin/cat', '/proc/sys/net/ipv4/ip_forward'])).stdout.trim();
      const res = await box.shell('n1', 'sysctl -w net.ipv4.ip_forward=1 && sysctl -n net.ipv4.ip_forward');
      expect(res.stdout.trim().split('\n').pop()).toBe('1');
      expect((await box.exec(['/usr/bin/cat', '/proc/sys/net/ipv4/ip_forward'])).stdout.trim()).toBe(root);
    });

    it('uses the node resolv.conf when it is a regular file', async () => {
      await box.exec(['/bin/sh', '-c', 'echo "nameserver 192.0.2.53" > /srv/lab/n2/resolv.conf']);
      const res = await box.shell('n2', 'cat /etc/resolv.conf');
      expect(res.stdout).toContain('nameserver 192.0.2.53');
    });

    it('runs nginx through node-shell from a config under /srv/lab on the read-only rootfs', async () => {
      const conf = [
        'pid /srv/lab/n2/nginx.pid;',
        'error_log /srv/lab/n2/error.log;',
        'events {}',
        'http {',
        '  access_log off;',
        '  client_body_temp_path /srv/lab/n2/tmp; proxy_temp_path /srv/lab/n2/tmp;',
        '  fastcgi_temp_path /srv/lab/n2/tmp; uwsgi_temp_path /srv/lab/n2/tmp; scgi_temp_path /srv/lab/n2/tmp;',
        '  server { listen 80; location / { return 200 "ok\\n"; } }',
        '}',
      ].join('\n');
      await box.exec(['/bin/sh', '-c', `mkdir -p /srv/lab/n2/tmp && cat > /srv/lab/n2/nginx.conf <<'X'\n${conf}\nX`]);
      const start = await box.shell('n2', 'nginx -c /srv/lab/n2/nginx.conf');
      expect(start.code, start.stderr).toBe(0);
      const res = await box.shell('n1', 'curl -s -m 3 http://10.9.0.2/');
      expect(res.stdout).toBe('ok\n');
      // The service runs without CAP_SYS_ADMIN (bit 21), like the learner's shell.
      const status = await box.exec(['/bin/sh', '-c', 'grep CapEff /proc/$(pgrep -o nginx)/status']);
      const capEff = BigInt(`0x${status.stdout.trim().split(/\s+/)[1]}`);
      expect(capEff & (1n << 21n)).toBe(0n);
    });

    it('keeps CAP_SYS_ADMIN only with --sysadmin (learner.sysAdmin labs)', async () => {
      const plain = await box.shell('n1', 'ip netns add mine');
      expect(plain.code).not.toBe(0);
      const sys = await box.shell('n1', 'ip netns add mine && ip netns del mine', ['--sysadmin']);
      expect(sys.code, sys.stderr).toBe(0);
    });
  });

  describe('sysadmin namespace persistence and mount isolation', () => {
    it('persists a namespace created in one --sysadmin shell to subsequent node-shell calls', async () => {
      const create = await box.shell(
        'n1',
        'ip netns add red && ip link add veth-a type veth peer name veth-b && ip link set veth-b netns red',
        ['--sysadmin'],
      );
      expect(create.code, create.stderr).toBe(0);

      // Visible from a second --sysadmin shell after the first exited (and veth inside survived).
      const inspectSys = await box.shell('n1', 'ip netns list | grep -Eq "^red([[:space:]]|$)" && ip -n red link show veth-b', ['--sysadmin']);
      expect(inspectSys.code, inspectSys.stderr).toBe(0);
      expect(inspectSys.stdout).toContain('veth-b');

      // Also visible in /run/netns from the container and non-sysadmin list, without allowing entry.
      const listPlain = await box.shell('n1', 'ip netns list');
      expect(listPlain.code, listPlain.stderr).toBe(0);
      expect(listPlain.stdout).toContain('red');
      const enterPlain = await box.shell('n1', 'ip -n red link show');
      expect(enterPlain.code).not.toBe(0);

      const del = await box.shell('n1', 'ip netns del red', ['--sysadmin']);
      expect(del.code, del.stderr).toBe(0);
    });

    it('does not propagate mounts made outside /run/netns in a --sysadmin shell', async () => {
      const mntRes = await box.shell(
        'n1',
        'mount -t tmpfs none /mnt && touch /mnt/leaked && mkdir -p /srv/lab/n1/sub && mount -t tmpfs none /srv/lab/n1/sub && touch /srv/lab/n1/sub/leaked',
        ['--sysadmin'],
      );
      expect(mntRes.code, mntRes.stderr).toBe(0);

      const otherShell = await box.shell('n1', 'test ! -e /mnt/leaked && test ! -e /srv/lab/n1/sub/leaked');
      expect(otherShell.code, 'mount outside /run/netns propagated to another node-shell').toBe(0);
      const containerRoot = await box.exec(['/bin/sh', '-c', 'test ! -e /mnt/leaked && test ! -e /srv/lab/n1/sub/leaked']);
      expect(containerRoot.code, 'mount outside /run/netns propagated to container root').toBe(0);
    });
  });

  describe('what node-shell blocks (each probe must fail)', () => {
    it.each([
      ['write a host-global sysctl', 'echo 60 > /proc/sys/vm/swappiness'],
      ['mount a tmpfs', 'mount -t tmpfs none /mnt'],
      ['create a namespace', 'ip netns add x'],
      ['enter another node (/run/netns/<B>)', 'nsenter --net=/run/netns/n2 true'],
      ['unshare -Urm, then write a host sysctl', 'unshare -Urm sh -c "echo 60 > /proc/sys/vm/swappiness"'],
      ['unshare -Urm, then remount /proc/sys rw', 'unshare -Urm sh -c "mount -o remount,rw /proc/sys"'],
      ['unshare -Urmpf, mount proc, write a host sysctl', 'unshare -Urmpf sh -c "mount -t proc proc /proc && echo 60 > /proc/sys/vm/swappiness"'],
      ['write /usr/bin', 'touch /usr/bin/x'],
      ['create /etc/ld.so.preload', 'touch /etc/ld.so.preload'],
      ['create /etc/netns', 'mkdir -p /etc/netns/n1'],
      ['exec a file from a tmpfs', 'cp /bin/true /tmp/t && /tmp/t'],
      ['remount /proc/sys rw (works with full privileges)', 'mount -o remount,rw /proc/sys'],
      ['hold CAP_SYS_ADMIN', 'capsh --has-p=cap_sys_admin'],
      ['hold CAP_SYS_MODULE', 'capsh --has-p=cap_sys_module'],
      ['hold CAP_SYS_PTRACE', 'capsh --has-p=cap_sys_ptrace'],
    ])('%s', async (_what, script) => {
      const res = await box.shell('n1', script);
      expect(res.code, `${script} succeeded: ${res.stdout}`).not.toBe(0);
    });

    it('cannot read environ or open mem of a process the API started with full capabilities (ttyd)', async () => {
      await box.exec(['/usr/bin/sleep', '600'], ['-d', '-e', 'PROBE_SECRET=s3cr3t']);
      const probe =
        'pid=$(pgrep -f "^/usr/bin/sleep 600$" | head -1); [ -n "$pid" ] || exit 9; ' +
        'cat /proc/$pid/environ >/dev/null 2>&1 && echo ENVIRON; ' +
        '{ exec 3<>/proc/$pid/mem; } 2>/dev/null && echo MEM; exit 0';
      // Control: with full capabilities environ is readable, so the probe tells the cases apart. Both
      // reads go through ptrace_may_access; the dropped shell fails its capability-subset rule, which
      // also refuses mem (stricter ATTACH mode). The control cannot open mem itself where Yama
      // ptrace_scope >= 1 limits attach to descendants, so mem is asserted only for the dropped shell.
      const control = await box.exec(['/bin/bash', '-c', probe]);
      expect(control.stdout).toContain('ENVIRON');
      // With full capabilities, opening mem of one's own child works (Yama allows descendants).
      const own = await box.exec(['/bin/bash', '-c', 'sleep 30 & { exec 3<>/proc/$!/mem; } 2>/dev/null && echo MEM; kill $!']);
      expect(own.stdout).toContain('MEM');
      const res = await box.shell('n1', probe);
      expect(res.code, res.stderr).toBe(0);
      expect(res.stdout).not.toContain('ENVIRON');
      expect(res.stdout).not.toContain('MEM');
    });

    it('does not bind a resolv.conf that is a symlink', async () => {
      await box.exec(['/bin/sh', '-c', 'rm -f /srv/lab/n1/resolv.conf && ln -s /proc/sys/vm/swappiness /srv/lab/n1/resolv.conf']);
      const res = await box.shell('n1', 'cat /etc/resolv.conf; echo 60 > /etc/resolv.conf && echo WROTE');
      expect(res.stdout).not.toContain('WROTE');
    });

    it('gains nothing from racing a symlink into resolv.conf', async () => {
      // The learner swaps a regular file and a symlink to a host-global sysctl while shells start.
      const racer = box.shell(
        'n1',
        'cd /srv/lab/n1; for i in $(seq 300); do echo nameserver 10.0.0.1 > r.tmp; mv -f r.tmp resolv.conf; ' +
          'ln -sf /proc/sys/vm/swappiness resolv.conf; done',
      );
      // A shell that got the sysctl bound sees a number; it writes the same value back (harmless) and
      // reports whether the write went through.
      const probe = 'c=$(cat /etc/resolv.conf 2>/dev/null); case "$c" in [0-9]*) echo BOUND; echo "$c" > /etc/resolv.conf 2>/dev/null && echo WROTE;; esac; exit 0';
      const tries = await Promise.all(Array.from({ length: 30 }, () => box.shell('n1', probe)));
      await racer;
      const out = tries.map((t) => t.stdout).join('');
      expect(out).not.toContain('WROTE');
      expect(out, 'node-shell bound a symlink target it did not check').not.toContain('BOUND');
    });

    it('does not enter a node that is a symlink or plain file in /run/netns', async () => {
      await box.shell('n1', 'ln -s /proc/1/ns/net /run/netns/evil; touch /run/netns/plain');
      expect((await box.exec(['/usr/local/bin/node-shell', 'evil', 'true'])).code).toBe(65);
      expect((await box.exec(['/usr/local/bin/node-shell', 'plain', 'true'])).code).toBe(65);
      await box.exec(['/usr/bin/rm', '-f', '/run/netns/evil', '/run/netns/plain']);
    });

    it('ignores BASH_ENV from the caller', async () => {
      await box.exec(['/bin/sh', '-c', 'echo "echo SOURCED" > /tmp/benv']);
      const res = await box.exec(['/usr/local/bin/node-shell', 'n1', '/bin/true'], ['-e', 'BASH_ENV=/tmp/benv']);
      expect(res.stdout).not.toContain('SOURCED');
    });

    it('refuses bad node names and missing nodes', async () => {
      expect((await box.exec(['/usr/local/bin/node-shell', '../x', 'true'])).code).toBe(64);
      expect((await box.exec(['/usr/local/bin/node-shell', 'sw-lan', 'true'])).code).toBe(64);
      expect((await box.exec(['/usr/local/bin/node-shell', 'N1', 'true'])).code).toBe(64);
      expect((await box.exec(['/usr/local/bin/node-shell', 'n9', 'true'])).code).toBe(65);
    });
  });

  it('has no /etc/netns and no setuid binaries', async () => {
    const res = await box.exec(['/bin/sh', '-c', 'test ! -e /etc/netns && find / -xdev -perm /6000 -type f | wc -l']);
    expect(res.stdout.trim()).toBe('0');
  });
});
