import { describe, it, expect } from 'vitest';
import { teardownSandboxGuard, type DockerCmdRunner } from '../../../tests/int/global-setup.js';

describe('global-setup sandbox & network guard (AC5)', () => {
  it('removes decoy by exact container ID, never by name, so a replacement container survives', async () => {
    const calls: Array<{ file: string; args: string[] }> = [];
    const decoyId = 'a'.repeat(64);
    const replacementId = 'b'.repeat(64);

    const fakeRunner: DockerCmdRunner = async (file, args) => {
      calls.push({ file, args });
      if (args[0] === 'container' && args[1] === 'inspect') {
        const target = args[args.length - 1];
        if (target === 'net-dojo-sandbox') {
          return { code: 0, stdout: `/net-dojo-sandbox\t${replacementId}\n`, stderr: '' };
        }
        return { code: 0, stdout: `/${target}\n`, stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect') {
        return { code: 1, stdout: '', stderr: 'No such network: net-dojo-net' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };

    await expect(
      teardownSandboxGuard(
        {
          decoys: ['kube-dojo-decoy-111111'],
          sandboxIdBefore: decoyId,
          createdDecoyId: decoyId,
          netIdBefore: undefined,
        },
        fakeRunner,
      ),
    ).rejects.toThrow(/do not use the app while test:int runs/i);

    const rmCalls = calls.filter((c) => c.args[0] === 'rm');
    expect(rmCalls.some((c) => c.args.includes(decoyId))).toBe(true);
    expect(rmCalls.some((c) => c.args.includes('net-dojo-sandbox'))).toBe(false);
    expect(rmCalls.some((c) => c.args.includes(replacementId))).toBe(false);
  });

  it('fails if net-dojo-net is created or changed during the suite, and never removes it', async () => {
    const calls: Array<{ file: string; args: string[] }> = [];
    const netId = 'c'.repeat(64);

    const fakeRunner: DockerCmdRunner = async (file, args) => {
      calls.push({ file, args });
      if (args[0] === 'container' && args[1] === 'inspect') {
        const target = args[args.length - 1];
        if (target === 'net-dojo-sandbox') {
          return { code: 0, stdout: `/net-dojo-sandbox\t${'d'.repeat(64)}\n`, stderr: '' };
        }
        return { code: 0, stdout: `/${target}\n`, stderr: '' };
      }
      if (args[0] === 'network' && args[1] === 'inspect') {
        return { code: 0, stdout: `net-dojo-net\t${netId}\n`, stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };

    await expect(
      teardownSandboxGuard(
        {
          decoys: [],
          sandboxIdBefore: 'd'.repeat(64),
          createdDecoyId: undefined,
          netIdBefore: undefined,
        },
        fakeRunner,
      ),
    ).rejects.toThrow(/net-dojo-net.*do not use the app while test:int runs/i);

    expect(calls.some((c) => c.args.includes('network') && c.args.includes('rm'))).toBe(false);
  });
});
