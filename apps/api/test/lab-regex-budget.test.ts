import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateCheck } from '../src/labs/evaluator/index.js';
import { defaultLabsDir, loadAllLabs, validateLabs } from '../src/labs/loader/index.js';

// AC15 of docs/specs/2026-12-16-stage-a-hardening.md: every shipped exec-output regex finishes within
// 100 ms on the 64 KiB the evaluator feeds it. Generic payloads miss quadratic patterns such as
// `A.*B` on a long line of A without B, so each regex is also fed its own literal tokens: the first
// k tokens repeated (never all of them, so the regex keeps searching), on one line and on many lines,
// plus generic payloads for regexes with no long literal (for example `a.*b` or `\d+\s+x.*y`).

// AC15 allows 100 ms, but a quadratic regex takes 40-110 ms on 64 KiB depending on load, so a 100 ms
// limit passes it by luck. A linear regex takes about 1 ms here; 25 ms fails every quadratic one seen.
const BUDGET_MS = 25;
const INPUT_CHARS = 64 * 1024;

/** Literal runs of a regex source, e.g. `src=10.30.3.10` and `dst=203.0.113.50` from `src=10\.30\.3\.10\s+dst=...`. */
function literalTokens(source: string): string[] {
  const DOT = '\u0000';
  return source
    .replace(/\\\./g, DOT)
    .split(/\\[a-zA-Z]|\\.|\[[^\]]*\][*+?]?|\(\?[:=!<]?|[()|^$.*+?{}]/)
    .map((t) => t.replaceAll(DOT, '.').trim())
    .filter((t) => t.length >= 3);
}

function fill(unit: string): string {
  return unit.repeat(Math.ceil(INPUT_CHARS / unit.length)).slice(0, INPUT_CHARS);
}

function payloadsFor(source: string): string[] {
  const tokens = literalTokens(source);
  const payloads = ['a', ' ', '\n', '1 ', 'a ', '1 x '].map(fill);
  for (let k = 1; k <= Math.max(1, tokens.length - 1); k++) {
    const head = tokens.slice(0, k);
    if (head.length === 0) break; // no long literal: the generic payloads above cover it
    payloads.push(fill(`${head.join(' ')} `), fill(`${head.join(' ')}\n`), fill(`${head.join('\n')}\n`));
  }
  return payloads;
}

describe('lab regex budget (AC15)', () => {
  it('extracts literal tokens from a regex source', () => {
    expect(literalTokens('src=10\\.30\\.3\\.10\\s+dst=203\\.0\\.113\\.50\\b.*dst=203\\.0\\.113\\.1\\b')).toEqual([
      'src=10.30.3.10',
      'dst=203.0.113.50',
      'dst=203.0.113.1',
    ]);
    expect(literalTokens('policy drop;[\\s\\S]*ct state established,related accept')).toEqual([
      'policy drop;',
      'ct state established,related accept',
    ]);
  });

  it('catches quadratic regexes, with and without long literals (control)', () => {
    expect(exceedsBudget(/policy drop;[\s\S]*ct state established,related accept/)).toBe(true);
    expect(exceedsBudget(/\d+\s+x.*y/)).toBe(true);
    // The control runs quadratic regexes on purpose; on a busy host that alone passes vitest's
    // default 5 s test timeout (seen at 5.5 s), so give it room.
  }, 30_000);

  /** Stops at the first payload over budget: a quadratic regex can take seconds on the worst one. */
  function exceedsBudget(slow: RegExp): boolean {
    return payloadsFor(slow.source).some((p) => {
      const t0 = performance.now();
      slow.test(p);
      return performance.now() - t0 > BUDGET_MS;
    });
  }

  it('every shipped lab and mock incident exec-output regex stays within budget on 64 KiB of its own tokens', async () => {
    const slow: string[] = [];
    // Mock incidents are not in the lab catalog, so add them explicitly.
    const mockLabs = validateLabs(defaultLabsDir()).mocks.flatMap((m) => m.labs);
    expect(mockLabs.length).toBeGreaterThan(0);
    for (const lab of [...loadAllLabs(defaultLabsDir()), ...mockLabs]) {
      for (const check of lab.checks) {
        if (check.type !== 'exec-output' || check.regex === undefined) continue;
        const once = { ...check, retryMs: 0 };
        for (const stdout of payloadsFor(check.regex)) {
          // Best of three, so one GC pause or a busy CPU does not fail a linear regex.
          let ms = Infinity;
          for (let i = 0; i < 3; i++) {
            const t0 = performance.now();
            await evaluateCheck(once, async () => ({ code: 0, stdout, stderr: '' }));
            ms = Math.min(ms, performance.now() - t0);
          }
          if (ms >= BUDGET_MS) slow.push(`${lab.id}:${check.id} ${ms.toFixed(0)} ms`);
        }
      }
    }
    expect(slow).toEqual([]);
  });

  // AC25 of docs/specs/2026-12-17-phase4-stage-c.md: the three m03 regexes must stay under 10 ms.
  it('m03 AC25 regexes stay under 10 ms on 64 KiB of their own tokens', async () => {
    const M03_BUDGET_MS = 10;
    const labs = loadAllLabs(defaultLabsDir());
    const targets: Array<[string, string]> = [
      ['nat-conntrack-incident', 'conntrack-nat-fixed'],
      ['nat-conntrack-incident', 'filter-forward-preserved'],
      ['dnat-port-forward', 'conntrack-dnat-router'],
    ];
    const slow: string[] = [];
    for (const [labId, checkId] of targets) {
      const check = labs.find((l) => l.id === labId)?.checks.find((c) => c.id === checkId);
      if (check?.type !== 'exec-output' || check.regex === undefined) {
        throw new Error(`${labId}:${checkId} has no regex`);
      }
      const once = { ...check, retryMs: 0 };
      for (const stdout of payloadsFor(check.regex)) {
        let ms = Infinity;
        for (let i = 0; i < 3; i++) {
          const t0 = performance.now();
          await evaluateCheck(once, async () => ({ code: 0, stdout, stderr: '' }));
          ms = Math.min(ms, performance.now() - t0);
        }
        if (ms >= M03_BUDGET_MS) slow.push(`${labId}:${checkId} ${ms.toFixed(0)} ms`);
      }
    }
    expect(slow).toEqual([]);
  });
});

// Real `conntrack -L` layouts (libnetfilter_conntrack src/conntrack/snprintf_default.c): accounting
// (`packets= bytes=`, on when nf_conntrack_acct=1 or a rule uses ct packets/bytes) and `[UNREPLIED]`
// sit between the original and the reply tuple. A speed rewrite of these regexes must keep them.
describe('m03 conntrack regexes accept every layout a correct solution prints', () => {
  const regexOf = (labId: string, checkId: string): RegExp => {
    const check = loadAllLabs(defaultLabsDir())
      .find((l) => l.id === labId)
      ?.checks.find((c) => c.id === checkId);
    if (check?.type !== 'exec-output' || check.regex === undefined) throw new Error(`${labId}:${checkId} has no regex`);
    return new RegExp(check.regex);
  };
  const line = (orig: string, mid: string, reply: string) =>
    `tcp      6 117 TIME_WAIT ${orig} ${mid}${reply} [ASSURED] mark=0 use=1`;

  it.each([
    ['snat-masquerade', 'conntrack-snat-router', '10.30.1.10', '198.51.100.10', '198.51.100.1'],
    ['nat-conntrack-incident', 'conntrack-nat-fixed', '10.30.3.10', '203.0.113.50', '203.0.113.1'],
  ])('%s:%s', (labId, checkId, client, server, publicIp) => {
    const re = regexOf(labId, checkId);
    const orig = `src=${client} dst=${server} sport=41234 dport=80`;
    const natted = `src=${server} dst=${publicIp} sport=80 dport=41234`;
    expect(re.test(line(orig, '', natted))).toBe(true);
    expect(re.test(line(orig, 'packets=6 bytes=377 ', `${natted} packets=4 bytes=290`))).toBe(true);
    expect(re.test(line(orig, '[UNREPLIED] ', natted))).toBe(true);
    expect(re.test(line(orig, 'packets=1 bytes=60 [UNREPLIED] ', natted))).toBe(true);
    // No NAT: the reply goes back to the private client address.
    expect(re.test(line(orig, '', `src=${server} dst=${client} sport=80 dport=41234`))).toBe(false);
  });

  it('dnat-port-forward:conntrack-dnat-router', () => {
    const re = regexOf('dnat-port-forward', 'conntrack-dnat-router');
    const orig = 'src=203.0.113.10 dst=203.0.113.1 sport=50000 dport=80';
    const dnatted = 'src=10.30.2.20 dst=203.0.113.10 sport=8080 dport=50000';
    expect(re.test(line(orig, '', dnatted))).toBe(true);
    expect(re.test(line(orig, 'packets=6 bytes=377 ', dnatted))).toBe(true);
    // Refused or not forwarded: the reply comes from the router itself.
    expect(re.test(line(orig, '', 'src=203.0.113.1 dst=203.0.113.10 sport=80 dport=50000'))).toBe(false);
  });
});

// AC17 of docs/specs/2026-12-17-stage-b-hardening.md: `ct state vmap { ... }` (nftables wiki, home
// router example) is a correct stateful rule. Real `nft list chain` output (nftables in the sandbox
// image): nft sorts vmap elements by state bit, so established and related always sit side by side.
describe('m07 ct state regexes accept the vmap form', () => {
  const regexOf = (labId: string, checkId: string): RegExp => {
    const check = loadAllLabs(defaultLabsDir())
      .find((l) => l.id === labId)
      ?.checks.find((c) => c.id === checkId);
    if (check?.type !== 'exec-output' || check.regex === undefined) throw new Error(`${labId}:${checkId} has no regex`);
    return new RegExp(check.regex);
  };
  const chain = (name: string, rules: string[]) =>
    `table inet fw {\n\tchain ${name} {\n\t\ttype filter hook ${name} priority filter; policy drop;\n${rules.map((r) => `\t\t${r}\n`).join('')}\t}\n}\n`;
  const vmap = 'ct state vmap { invalid : drop, established : accept, related : accept }';
  /** The one ct state check of the lab: the only exec-output regex with a vmap branch. */
  const vmapCheckId = (labId: string): string => {
    const lab = loadAllLabs(defaultLabsDir()).find((l) => l.id === labId);
    const ids = lab?.checks.filter((c) => c.type === 'exec-output' && c.regex?.includes('vmap')).map((c) => c.id) ?? [];
    expect(ids).toHaveLength(1);
    return ids[0]!;
  };

  it.each([
    ['stateful-default-drop', 'input'],
    ['firewall-traffic-incident', 'forward'],
  ])('%s', (labId, hook) => {
    const re = regexOf(labId, vmapCheckId(labId));
    expect(re.test(chain(hook, ['ct state established,related accept']))).toBe(true);
    expect(re.test(chain(hook, [vmap]))).toBe(true);
    expect(re.test(chain(hook, ['ct state vmap { established : accept }']))).toBe(false);
    expect(re.test(chain(hook, ['ct state vmap { established : accept, related : drop }']))).toBe(false);
  });

  it('stateful-default-drop still needs the vmap before the counted drop rule', () => {
    const re = regexOf('stateful-default-drop', vmapCheckId('stateful-default-drop'));
    expect(re.test(chain('input', ['counter name "dropped_in" drop', vmap]))).toBe(false);
  });
});

// AC21 of docs/specs/2026-12-17-stage-b-hardening.md: i4 accepts DNS:app.example anywhere in the SAN list
// (`openssl x509 -noout -issuer -ext subjectAltName` output, OpenSSL 3).
describe('mock i4 SAN regex', () => {
  const check = validateLabs(defaultLabsDir())
    .mocks.flatMap((m) => m.labs)
    .find((l) => l.id.startsWith('i4-'))
    ?.checks.find((c) => c.id === 'client-trusts-cert');
  if (check?.type !== 'exec-output' || check.regex === undefined) throw new Error('i4 client-trusts-cert has no regex');
  const re = new RegExp(check.regex);
  const out = (san: string) => `issuer=CN=Lab Root CA\nX509v3 Subject Alternative Name: \n    ${san}`;

  it('accepts the name first, second or alone; rejects look-alikes and a missing name', () => {
    expect(re.test(out('DNS:app.example'))).toBe(true);
    expect(re.test(out('DNS:app.example, DNS:www.example'))).toBe(true);
    expect(re.test(out('DNS:www.example, DNS:app.example'))).toBe(true);
    expect(re.test(out('DNS:www.example, IP Address:10.40.1.20'))).toBe(false);
    expect(re.test(out('DNS:app.example.evil'))).toBe(false);
    expect(re.test(out('DNS:myapp.example'))).toBe(false);
  });
});

// Lab content review round 1 (stage B hardening): m06 issuer with CN at any RDN position; i3 needs a cached TTL.
describe('m06 issuer and mock i3 cache regexes', () => {
  const all = validateLabs(defaultLabsDir());
  const regexOf = (labId: string, checkId: string) => {
    const lab = [...all.labs, ...all.mocks.flatMap((m) => m.labs)].find((l) => l.id === labId || l.id.startsWith(labId));
    const check = lab?.checks.find((c) => c.id === checkId);
    if (check?.type !== 'exec-output' || check.regex === undefined) throw new Error(`${labId}/${checkId} has no regex`);
    return new RegExp(check.regex);
  };

  it('m06 accepts CN=Lab Root CA as a whole RDN at any position', () => {
    const re = regexOf('tls-ca-chain', 'cert-signed-by-ca');
    for (const ok of [
      'issuer=CN=Lab Root CA',
      'issuer=CN=Lab Root CA,O=Lab',
      'issuer=O=Lab,CN=Lab Root CA',
      'issuer=emailAddress=a@b.c,CN=Lab Root CA,O=Lab,C=VN',
    ])
      expect(re.test(ok), ok).toBe(true);
    for (const bad of ['issuer=CN=Lab Root CA X', 'issuer=CN=Other CA', 'issuer=CN=Other,O=Lab Root CA', 'issuer=CN=My Lab Root CA'])
      expect(re.test(bad), bad).toBe(false);
  });

  it('i3 accepts a counted-down cached TTL and rejects the forwarded TTL 30', () => {
    const re = regexOf('i3-', 'client-resolves-db-cached');
    expect(re.test('db.app.internal.\t29\tIN\tA\t10.30.2.60')).toBe(true);
    expect(re.test('db.app.internal.\t5\tIN\tA\t10.30.2.60')).toBe(true);
    expect(re.test('db.app.internal.\t30\tIN\tA\t10.30.2.60')).toBe(false);
  });
});

// AC12 of docs/specs/2026-12-19-stage-c-followups.md: tightened m11/m12 checks and negative cases.
describe('m11 and m12 AC12 check guards', () => {
  it('user-defined-dns:network-app-net matches whole container names only', () => {
    const check = loadAllLabs(defaultLabsDir())
      .find((l) => l.id === 'user-defined-dns')
      ?.checks.find((c) => c.id === 'network-app-net');
    if (check?.type !== 'exec-output' || check.regex === undefined) {
      throw new Error('user-defined-dns:network-app-net has no regex');
    }
    const re = new RegExp(check.regex);
    expect(re.test('bridge api client \n')).toBe(true);
    expect(re.test('bridge client api \n')).toBe(true);
    expect(re.test('bridge api client\n')).toBe(true);
    expect(re.test('bridge api-x client \n')).toBe(false);
    expect(re.test('bridge x-api client \n')).toBe(false);
    expect(re.test('bridge api client-x \n')).toBe(false);
    expect(re.test('bridge myapi client \n')).toBe(false);
    expect(re.test('overlay api client \n')).toBe(false);
  });

  it('coredns-ndots-incident:no-shortcuts rejects direct /etc/resolv.conf and Corefile edits', () => {
    const check = loadAllLabs(defaultLabsDir())
      .find((l) => l.id === 'coredns-ndots-incident')
      ?.checks.find((c) => c.id === 'no-shortcuts');
    if (check?.type !== 'exec-output') {
      throw new Error('coredns-ndots-incident:no-shortcuts is not exec-output');
    }
    const rawScript = check.argv[2];
    if (!rawScript) throw new Error('missing shell script');

    const stockCorefile = `.:53 {
    errors
    ready
    kubernetes cluster.local in-addr.arpa ip6.arpa {
       pods insecure
       fallthrough in-addr.arpa ip6.arpa
       ttl 30
    }
    forward . /etc/resolv.conf {
       max_concurrent 1000
    }
    cache 30
    loop
    reload
    loadbalance
}`;

    const runScenario = (opts: {
      dnsPolicy?: string;
      specSearches?: string;
      specNs?: string;
      resolv?: string;
      corefile?: string;
    }): { ok: boolean; stdout: string } => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-noshortcut-'));
      try {
        const fakeKubectl = path.join(dir, 'kubectl');
        fs.writeFileSync(
          fakeKubectl,
          `#!/bin/sh
args="$*"
case "$args" in
  *"get pod client -o jsonpath='{.spec.hostNetwork}'"*|*"get pod client -o jsonpath={.spec.hostNetwork}"*) echo "" ;;
  *"jsonpath={.status.podIP}"*) echo "10.244.1.5" ;;
  *"jsonpath={.status.hostIP}"*) echo "172.18.0.2" ;;
  *"get svc api-svc -o jsonpath={.spec.clusterIP}"*) echo "10.96.42.10" ;;
  *"grep -qiF"*"/etc/hosts"*) exit 1 ;;
  *"jsonpath={.spec.dnsPolicy}"*) echo "${opts.dnsPolicy ?? 'None'}" ;;
  *"jsonpath={.spec.dnsConfig.searches[*]}"*) echo "${opts.specSearches ?? 'wrong-ns.svc.cluster.local cluster.local'}" ;;
  *"jsonpath={.spec.dnsConfig.nameservers[*]}"*) echo "${opts.specNs ?? '10.96.0.10'}" ;;
  *"cat /etc/resolv.conf"*) printf '%b\n' '${opts.resolv ?? 'search wrong-ns.svc.cluster.local cluster.local\\nnameserver 10.96.0.10\\noptions ndots:1'}' ;;
  *"get configmap coredns -o jsonpath={.data.Corefile}"*) cat <<'COREFILE'
${opts.corefile ?? stockCorefile}
COREFILE
    ;;
  *) exit 1 ;;
esac
`,
          { mode: 0o755 },
        );
        const patched = rawScript.replace('/usr/local/bin/kubectl', fakeKubectl);
        const stdout = execFileSync('/bin/sh', ['-c', patched], { encoding: 'utf8' });
        return { ok: true, stdout };
      } catch {
        return { ok: false, stdout: '' };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    };

    const startRes = runScenario({});
    expect(startRes.ok).toBe(true);
    expect(startRes.stdout).toContain('NO_SHORTCUT_OK');

    const clusterFirstRes = runScenario({
      dnsPolicy: 'ClusterFirst',
      specSearches: '',
      specNs: '',
      resolv: 'search lab-dns-inc.svc.cluster.local svc.cluster.local cluster.local\\nnameserver 10.96.0.10\\noptions ndots:5',
    });
    expect(clusterFirstRes.ok).toBe(true);

    // Direct /etc/resolv.conf edit while Pod spec is unchanged (dnsPolicy: None).
    expect(
      runScenario({
        resolv: 'search lab-dns-inc.svc.cluster.local svc.cluster.local cluster.local\\nnameserver 10.96.0.10\\noptions ndots:1',
      }).ok,
    ).toBe(false);

    // dnsPolicy: Default + direct /etc/resolv.conf edit fails (no default branch pass).
    expect(
      runScenario({
        dnsPolicy: 'Default',
        resolv: 'search lab-dns-inc.svc.cluster.local svc.cluster.local cluster.local\\nnameserver 10.96.0.10\\noptions ndots:5',
      }).ok,
    ).toBe(false);

    // ClusterFirst with edited searches fails.
    expect(
      runScenario({
        dnsPolicy: 'ClusterFirst',
        specSearches: '',
        specNs: '',
        resolv: 'search wrong-ns.svc.cluster.local cluster.local\\nnameserver 10.96.0.10\\noptions ndots:5',
      }).ok,
    ).toBe(false);

    // ClusterFirst with extra nameservers from dnsConfig passes if 10.96.0.10 is first.
    expect(
      runScenario({
        dnsPolicy: 'ClusterFirst',
        specSearches: '',
        specNs: '192.0.2.53',
        resolv: 'search lab-dns-inc.svc.cluster.local svc.cluster.local cluster.local\\nnameserver 10.96.0.10\\nnameserver 192.0.2.53\\noptions ndots:5',
      }).ok,
    ).toBe(true);

    // Edited nameserver fails under both None and ClusterFirst (when 10.96.0.10 is not first).
    expect(
      runScenario({
        resolv: 'search wrong-ns.svc.cluster.local cluster.local\\nnameserver 10.96.42.10\\noptions ndots:1',
      }).ok,
    ).toBe(false);
    expect(
      runScenario({
        dnsPolicy: 'ClusterFirst',
        specSearches: '',
        specNs: '',
        resolv: 'search lab-dns-inc.svc.cluster.local svc.cluster.local cluster.local\\nnameserver 10.96.42.10\\noptions ndots:5',
      }).ok,
    ).toBe(false);
    expect(
      runScenario({
        dnsPolicy: 'ClusterFirst',
        specSearches: '',
        specNs: '192.0.2.53',
        resolv: 'search lab-dns-inc.svc.cluster.local svc.cluster.local cluster.local\\nnameserver 192.0.2.53\\nnameserver 10.96.0.10\\noptions ndots:5',
      }).ok,
    ).toBe(false);

    // CoreDNS Corefile edits using rewrite or hosts plugins.
    expect(
      runScenario({
        corefile: `${stockCorefile}\nrewrite name exact api-svc api-svc.lab-dns-inc.svc.cluster.local`,
      }).ok,
    ).toBe(false);
    expect(
      runScenario({
        corefile: `${stockCorefile}\nhosts { 10.96.42.10 api-svc }`,
      }).ok,
    ).toBe(false);
  });
});
