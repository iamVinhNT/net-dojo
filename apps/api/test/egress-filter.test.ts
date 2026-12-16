import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Lab } from '@net-dojo/shared';
import {
  ForeignNameError,
  ProcessError,
  resetDockerRunner,
  setDockerRunner,
} from '../src/docker/index.js';
import {
  buildEgressRuleset,
  generateArpMark,
  installEgressFilter,
  parseContainerNetworkIdentity,
} from '../src/env/egress-filter.js';
import { startSandbox } from '../src/env/sandbox.js';

interface RecordedCall {
  cmd: string;
  args: string[];
  input?: string;
}

function makeSampleLab(): Lab {
  return {
    id: 'test-egress',
    title: 'Lab kiểm tra egress',
    module: 1,
    competencies: ['net.1.ip'],
    kind: 'guided',
    level: 1,
    minutes: 5,
    env: 'sandbox',
    objectives: ['Test'],
    topology: {
      nodes: ['n1'],
      links: [],
      addresses: {},
      routes: {},
    },
    setup: { steps: [] },
    checks: [
      {
        id: 'ok',
        description: 'noop',
        type: 'exec-output',
        node: 'n1',
        argv: ['/bin/true'],
        equals: '',
        weight: 1,
        timeoutMs: 3000,
        retryMs: 3000,
      },
    ],
    hints: ['h1', 'h2', 'h3'],
  };
}

describe('env/egress-filter', () => {
  let calls: RecordedCall[];

  beforeEach(() => {
    calls = [];
  });

  afterEach(() => {
    resetDockerRunner();
  });

  describe('parseContainerNetworkIdentity', () => {
    it('extracts and normalizes MAC and IPv4 for the target network', () => {
      const json = JSON.stringify({
        'net-dojo-net': {
          MacAddress: 'AA:BB:CC:DD:EE:FF',
          IPAddress: '10.200.5.2',
        },
      });
      expect(parseContainerNetworkIdentity(json, 'net-dojo-net')).toEqual({
        mac: 'aa:bb:cc:dd:ee:ff',
        ip: '10.200.5.2',
      });
    });

    it('rejects missing network, malformed JSON, and invalid MAC or IPv4', () => {
      expect(() => parseContainerNetworkIdentity('not-json', 'net-dojo-net')).toThrow(/parse/i);
      expect(() => parseContainerNetworkIdentity('[]', 'net-dojo-net')).toThrow(/shape/i);
      expect(() => parseContainerNetworkIdentity('{}', 'net-dojo-net')).toThrow(/not attached/i);
      expect(() =>
        parseContainerNetworkIdentity(
          JSON.stringify({ 'net-dojo-net': { MacAddress: 'bad', IPAddress: '10.0.0.2' } }),
          'net-dojo-net',
        ),
      ).toThrow(/MAC/i);
      expect(() =>
        parseContainerNetworkIdentity(
          JSON.stringify({ 'net-dojo-net': { MacAddress: '02:42:0a:00:00:02', IPAddress: '::1' } }),
          'net-dojo-net',
        ),
      ).toThrow(/IPv4/i);
    });
  });

  describe('buildEgressRuleset', () => {
    it('builds nftables ruleset without sandbox_mark, using skuid 0 for IPv4 and random mark for ARP', () => {
      const mark = generateArpMark();
      expect(mark).toMatch(/^0x[0-9a-f]{8}$/);
      expect(mark).not.toBe('0x00000000');

      const ruleset = buildEgressRuleset('AA:BB:CC:DD:EE:01', '10.200.5.2', mark);
      expect(ruleset).not.toContain('sandbox_mark');
      expect(ruleset).toContain('table arp sandbox_arp_mark');
      expect(ruleset).toContain(`meta mark set ${mark}`);
      expect(ruleset).toContain('table netdev sandbox_egress');
      expect(ruleset).toContain('type filter hook egress device eth0 priority 0; policy drop;');
      expect(ruleset).toContain('ether saddr != aa:bb:cc:dd:ee:01 drop');
      expect(ruleset).toContain(`ether type arp meta mark ${mark} arp saddr ip == 10.200.5.2 accept`);
      expect(ruleset).toContain('ip saddr == 10.200.5.2 meta skuid 0 accept');
      expect(ruleset).toMatch(/IPv6.*dropped by policy/i);
    });

    it('rejects invalid MAC, IPv4, or ARP mark inputs', () => {
      expect(() => buildEgressRuleset('aa:bb:cc:dd:ee:01\nflush ruleset', '10.0.0.2')).toThrow(/MAC/i);
      expect(() => buildEgressRuleset('aa:bb:cc:dd:ee:01', '10.0.0.2; drop')).toThrow(/IPv4/i);
      expect(() => buildEgressRuleset('aa:bb:cc:dd:ee:01', '10.0.0.2', '1')).toThrow(/mark/i);
    });
  });

  describe('installEgressFilter', () => {
    it('rejects foreign container or network names', async () => {
      await expect(installEgressFilter('other-container', 'net-dojo-net')).rejects.toThrow(ForeignNameError);
      await expect(installEgressFilter('net-dojo-sandbox', 'bridge')).rejects.toThrow(ForeignNameError);
    });

    it('inspects container via `docker container inspect` and loads nft ruleset with a random ARP mark', async () => {
      setDockerRunner(async (cmd, args, opts) => {
        calls.push({ cmd, args, input: opts?.input });
        if (args[2] === 'container' && args[3] === 'inspect') {
          return {
            stdout: JSON.stringify({
              'net-dojo-test-net': { MacAddress: '32:dc:00:7c:15:13', IPAddress: '10.200.5.2' },
            }),
            stderr: '',
            exitCode: 0,
          };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      });

      await installEgressFilter('net-dojo-test-ctr', 'net-dojo-test-net');
      await installEgressFilter('net-dojo-test-ctr', 'net-dojo-test-net');

      expect(calls).toHaveLength(4);
      expect(calls[0]?.args).toEqual([
        '--context',
        'default',
        'container',
        'inspect',
        '--format',
        '{{json .NetworkSettings.Networks}}',
        'net-dojo-test-ctr',
      ]);
      expect(calls[1]?.args).toEqual([
        '--context',
        'default',
        'exec',
        '-i',
        'net-dojo-test-ctr',
        '/usr/sbin/nft',
        '-f',
        '-',
      ]);
      const ruleset1 = calls[1]?.input ?? '';
      const ruleset2 = calls[3]?.input ?? '';
      expect(ruleset1).not.toContain('sandbox_mark');
      expect(ruleset1).toContain('ether saddr != 32:dc:00:7c:15:13 drop');
      expect(ruleset1).toContain('ip saddr == 10.200.5.2 meta skuid 0 accept');
      const m1 = /meta mark set (0x[0-9a-f]{8})/.exec(ruleset1)?.[1];
      const m2 = /meta mark set (0x[0-9a-f]{8})/.exec(ruleset2)?.[1];
      expect(m1).toMatch(/^0x[0-9a-f]{8}$/);
      expect(m2).toMatch(/^0x[0-9a-f]{8}$/);
      expect(m1).not.toBe(m2);
    });

    it('causes startSandbox to fail and remove container if filter install fails', async () => {
      let inspectContainerCount = 0;
      setDockerRunner(async (cmd, args, opts) => {
        calls.push({ cmd, args, input: opts?.input });
        if (args[2] === 'container' && args[3] === 'inspect') {
          if (args.includes('{{json .NetworkSettings.Networks}}')) {
            return {
              stdout: JSON.stringify({
                'net-dojo-net': { MacAddress: '32:dc:00:7c:15:13', IPAddress: '10.200.5.2' },
              }),
              stderr: '',
              exitCode: 0,
            };
          }
          inspectContainerCount++;
          return inspectContainerCount === 1
            ? (() => {
                throw new ProcessError('no such container', 1, '', 'No such container');
              })()
            : { stdout: '/net-dojo-sandbox true\n', stderr: '', exitCode: 0 };
        }
        if (args[2] === 'network' && args[3] === 'inspect') {
          return { stdout: 'net-dojo-net\ttrue\n', stderr: '', exitCode: 0 };
        }
        if (args[2] === 'exec' && args.includes('/usr/sbin/nft')) {
          throw new ProcessError('nft failed', 1, '', 'Operation not permitted');
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      });

      await expect(startSandbox(makeSampleLab(), { imageTag: 'net-dojo-sandbox:test' })).rejects.toThrow(
        /nft failed/,
      );
      expect(calls.some((c) => c.args.slice(2, 6).join(' ') === 'container rm --force net-dojo-sandbox')).toBe(
        true,
      );
      expect(calls.some((c) => c.args.includes('/usr/sbin/ip') && c.args.includes('-batch'))).toBe(false);
    });
  });
});
