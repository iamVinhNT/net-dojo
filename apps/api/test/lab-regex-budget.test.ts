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
  });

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
