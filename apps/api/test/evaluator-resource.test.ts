import { afterEach, describe, expect, it } from 'vitest';
import { Check as CheckSchema, type Check } from '@net-dojo/shared';
import {
  evaluate as evaluateJsonPath,
  evaluateStrict,
} from '../src/labs/jsonpath/index.js';
import {
  buildCheckCommand,
  createDindRunner,
  createWorkstationRunner,
  evaluateCheck,
  evaluateChecks,
  KUBECTL_BIN,
  WORKSTATION_KUBECONFIG_PATH,
  WORKSTATION_USER,
  type NodeRunner,
} from '../src/labs/evaluator/index.js';
import { ForeignNameError, ProcessError, resetDockerRunner, setDockerRunner } from '../src/docker/index.js';

function parseCheck(raw: unknown): Check {
  return CheckSchema.parse(raw);
}

function resourceCheck(extra: Record<string, unknown>, target: Record<string, unknown> = { kind: 'Pod', name: 'my-pod', namespace: 'lab-app' }): Check {
  return parseCheck({
    id: 'chk-res',
    description: 'resource check',
    type: 'resource',
    resource: target,
    retryMs: 0,
    ...extra,
  });
}

afterEach(() => {
  resetDockerRunner();
});

describe('evaluator: dind & workstation runners', () => {
  it('createDindRunner runs docker exec <container> <argv> and rejects foreign names or wrong targets', async () => {
    expect(() => createDindRunner('evil-dind')).toThrow(ForeignNameError);

    const calls: Array<{ cmd: string; args: string[]; timeoutMs?: number }> = [];
    setDockerRunner(async (cmd, args, opts) => {
      calls.push({ cmd, args, timeoutMs: opts?.timeoutMs });
      return { exitCode: 0, stdout: 'ok\n', stderr: '' };
    });

    const runner = createDindRunner('net-dojo-test-dind-1');
    await expect(runner('workstation', ['/usr/local/bin/docker', 'ps'], { timeoutMs: 2000 })).rejects.toThrow(/Invalid target/);

    const out = await runner('dind', ['/usr/local/bin/docker', 'ps', '-q'], { timeoutMs: 2500 });
    expect(out).toEqual({ code: 0, stdout: 'ok\n', stderr: '' });
    expect(calls[0]?.args).toEqual([
      '--context',
      'default',
      'exec',
      'net-dojo-test-dind-1',
      '/usr/bin/timeout',
      '-s',
      'KILL',
      '3',
      '/usr/local/bin/docker',
      'ps',
      '-q',
    ]);
    expect(calls[0]?.timeoutMs).toBeGreaterThanOrEqual(4000);
  });

  it('falls back to unwrapped exec only when /usr/bin/timeout reports exit 127', async () => {
    const calls: Array<{ args: string[]; timeoutMs?: number }> = [];
    setDockerRunner(async (_cmd, args, opts) => {
      calls.push({ args, timeoutMs: opts?.timeoutMs });
      if (args.includes('/usr/bin/timeout')) {
        throw new ProcessError('not found', 127, '', '/usr/bin/timeout: not found');
      }
      return { exitCode: 0, stdout: 'ok\n', stderr: '' };
    });

    const runner = createDindRunner('net-dojo-test-dind-fallback');
    const out = await runner('dind', ['/usr/local/bin/docker', 'ps'], { timeoutMs: 2500 });
    expect(out).toEqual({ code: 0, stdout: 'ok\n', stderr: '' });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.args).toContain('/usr/bin/timeout');
    expect(calls[1]?.args).toEqual([
      '--context',
      'default',
      'exec',
      'net-dojo-test-dind-fallback',
      '/usr/local/bin/docker',
      'ps',
    ]);
    expect(calls[1]?.timeoutMs).toBe(2500);
  });

  it('createWorkstationRunner runs docker exec --user 1000:1000 <container> <argv>', async () => {
    expect(() => createWorkstationRunner('foreign-ws')).toThrow(ForeignNameError);

    const calls: Array<{ cmd: string; args: string[]; timeoutMs?: number }> = [];
    setDockerRunner(async (cmd, args, opts) => {
      calls.push({ cmd, args, timeoutMs: opts?.timeoutMs });
      return { exitCode: 0, stdout: '{}', stderr: '' };
    });

    const runner = createWorkstationRunner('net-dojo-test-ws-1');
    await expect(runner('dind', ['/usr/local/bin/kubectl', 'version'], { timeoutMs: 2000 })).rejects.toThrow(/Invalid target/);

    await runner('workstation', [KUBECTL_BIN, '--kubeconfig', WORKSTATION_KUBECONFIG_PATH, 'get', 'Pod', '-o', 'json'], {
      timeoutMs: 3000,
    });
    expect(calls[0]?.args).toEqual([
      '--context',
      'default',
      'exec',
      '--user',
      WORKSTATION_USER,
      'net-dojo-test-ws-1',
      '/usr/bin/timeout',
      '-s',
      'KILL',
      '3',
      KUBECTL_BIN,
      '--kubeconfig',
      WORKSTATION_KUBECONFIG_PATH,
      'get',
      'Pod',
      '-o',
      'json',
    ]);
  });

  it('handles ProcessError timeouts and daemon errors on dind/workstation runners', async () => {
    const runner = createWorkstationRunner('net-dojo-test-ws-2');

    setDockerRunner(async () => {
      throw new ProcessError('timed out', 124, '', '');
    });
    await expect(runner('workstation', [KUBECTL_BIN, 'get', 'pods'], { timeoutMs: 1000 })).rejects.toThrow('timed out');

    setDockerRunner(async () => {
      throw new ProcessError('no such container', 1, '', 'Error response from daemon: No such container: net-dojo-test-ws-2');
    });
    await expect(runner('workstation', [KUBECTL_BIN, 'get', 'pods'], { timeoutMs: 1000 })).rejects.toThrow('unavailable');

    // Non-zero command exit (e.g. kubectl NotFound) returns { code, stdout, stderr }.
    setDockerRunner(async () => {
      throw new ProcessError('not found', 1, '', 'Error from server (NotFound): pods "web" not found');
    });
    await expect(runner('workstation', [KUBECTL_BIN, 'get', 'pod', 'web'], { timeoutMs: 1000 })).resolves.toEqual({
      code: 1,
      stdout: '',
      stderr: 'Error from server (NotFound): pods "web" not found',
    });
  });
});

describe('evaluator: buildCheckCommand for resource checks', () => {
  it('builds fixed kubectl argv with --kubeconfig inside workstation and never includes jsonpath', () => {
    const named = resourceCheck(
      { jsonpath: '{.status.phase}', equals: 'Running' },
      { kind: 'Pod', name: 'web', namespace: 'lab-app' },
    );
    const namedCmd = buildCheckCommand(named);
    expect(namedCmd.node).toBe('workstation');
    expect(namedCmd.argv).toEqual([
      '/usr/local/bin/kubectl',
      '--kubeconfig',
      '/etc/net-dojo/kubeconfig',
      '--request-timeout=3s',
      'get',
      'Pod',
      'web',
      '-n',
      'lab-app',
      '-o',
      'json',
    ]);

    const selected = resourceCheck(
      { jsonpath: '{.status.phase}', equals: 'Running' },
      { kind: 'Pod', namespace: 'lab-app', selector: { tier: 'api', app: 'web' } },
    );
    const selCmd = buildCheckCommand(selected);
    expect(selCmd.node).toBe('workstation');
    expect(selCmd.argv).toEqual([
      '/usr/local/bin/kubectl',
      '--kubeconfig',
      '/etc/net-dojo/kubeconfig',
      '--request-timeout=3s',
      'get',
      'Pod',
      '-n',
      'lab-app',
      '-l',
      'app=web,tier=api',
      '-o',
      'json',
    ]);

    const clusterScoped = resourceCheck(
      { exists: true },
      { kind: 'Namespace', name: 'lab-app' },
    );
    expect(buildCheckCommand(clusterScoped).argv).toEqual([
      '/usr/local/bin/kubectl',
      '--kubeconfig',
      '/etc/net-dojo/kubeconfig',
      '--request-timeout=3s',
      'get',
      'Namespace',
      'lab-app',
      '-o',
      'json',
    ]);
  });
});

describe('evaluator: resource check assertions (named object)', () => {
  it('supports exists and absent without jsonpath, including NotFound', async () => {
    const existsCheck = resourceCheck({ exists: true });
    expect(
      (await evaluateCheck(existsCheck, async () => ({ code: 0, stdout: '{"kind":"Pod"}', stderr: '' }))).passed,
    ).toBe(true);

    const notFoundRunner: NodeRunner = async () => ({
      code: 1,
      stdout: '',
      stderr: 'Error from server (NotFound): pods "my-pod" not found\n',
    });
    const missingRes = await evaluateCheck(existsCheck, notFoundRunner);
    expect(missingRes.passed).toBe(false);
    expect(missingRes.error).toBeUndefined();

    const absentCheck = resourceCheck({ absent: true });
    expect((await evaluateCheck(absentCheck, notFoundRunner)).passed).toBe(true);
    expect(
      (await evaluateCheck(absentCheck, async () => ({ code: 0, stdout: '{"kind":"Pod"}', stderr: '' }))).passed,
    ).toBe(false);
  });

  it('supports absent and exists with jsonpath, including NotFound', async () => {
    const notFoundRunner: NodeRunner = async () => ({
      code: 1,
      stdout: '',
      stderr: 'Error from server (NotFound): pods "my-pod" not found\n',
    });
    const jpAbsent = resourceCheck({ jsonpath: '{.spec.nodeName}', absent: true });
    expect((await evaluateCheck(jpAbsent, notFoundRunner)).passed).toBe(true);
    expect(
      (await evaluateCheck(jpAbsent, async () => ({ code: 0, stdout: '{"spec":{}}', stderr: '' }))).passed,
    ).toBe(true);
    expect(
      (await evaluateCheck(jpAbsent, async () => ({ code: 0, stdout: '{"spec":{"nodeName":"n1"}}', stderr: '' }))).passed,
    ).toBe(false);

    const jpExists = resourceCheck({ jsonpath: '{.spec.nodeName}', exists: true });
    expect((await evaluateCheck(jpExists, notFoundRunner)).passed).toBe(false);
    expect(
      (await evaluateCheck(jpExists, async () => ({ code: 0, stdout: '{"spec":{}}', stderr: '' }))).passed,
    ).toBe(false);
    expect(
      (await evaluateCheck(jpExists, async () => ({ code: 0, stdout: '{"spec":{"nodeName":"n1"}}', stderr: '' }))).passed,
    ).toBe(true);
  });

  it('supports equals and matches on named objects (single and wildcard values)', async () => {
    const pod = {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: 'my-pod' },
      status: {
        phase: 'Running',
        containerStatuses: [
          { name: 'c1', ready: true },
          { name: 'c2', ready: false },
        ],
      },
    };
    const runner: NodeRunner = async () => ({ code: 0, stdout: JSON.stringify(pod), stderr: '' });

    const eqPass = resourceCheck({ jsonpath: '{.status.phase}', equals: 'Running' });
    expect((await evaluateCheck(eqPass, runner)).passed).toBe(true);

    const eqWildcardFail = resourceCheck({ jsonpath: '{.status.containerStatuses[*].ready}', equals: 'true' });
    const wildRes = await evaluateCheck(eqWildcardFail, runner);
    expect(wildRes.passed).toBe(false);
    expect(wildRes.message).toContain('false');

    const matchesPass = resourceCheck({ jsonpath: '{.status.phase}', matches: '^Run' });
    expect((await evaluateCheck(matchesPass, runner)).passed).toBe(true);

    const matchesFail = resourceCheck({ jsonpath: '{.status.phase}', matches: '^Succ' });
    expect((await evaluateCheck(matchesFail, runner)).passed).toBe(false);
  });

  it('caps matches input to 64 KiB on resource checks', async () => {
    const big = `${'y'.repeat(70 * 1024)}needle`;
    const pod = { kind: 'Pod', metadata: { annotations: { big } } };
    const check = resourceCheck({ jsonpath: '{.metadata.annotations.big}', matches: 'needle' });
    const res = await evaluateCheck(check, async () => ({ code: 0, stdout: JSON.stringify(pod), stderr: '' }));
    expect(res.passed).toBe(false);
  });
});

describe('evaluator: resource check assertions (selector)', () => {
  const pod = (name: string, restartCount: unknown) => ({
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name, labels: { app: 'web' } },
    status: { containerStatuses: [{ name: 'app', restartCount, ready: true }] },
  });

  const listRunner = (items: unknown[]): NodeRunner => async () => ({
    code: 0,
    stdout: JSON.stringify({ apiVersion: 'v1', kind: 'List', items }),
    stderr: '',
  });

  it('supports selector exists and absent (including kubectl No resources found)', async () => {
    const selTarget = { kind: 'Pod', namespace: 'lab-app', selector: { app: 'web' } };
    const existsCheck = resourceCheck({ exists: true }, selTarget);
    const absentCheck = resourceCheck({ absent: true }, selTarget);

    expect((await evaluateCheck(existsCheck, listRunner([pod('a', 0)]))).passed).toBe(true);
    expect((await evaluateCheck(existsCheck, listRunner([]))).passed).toBe(false);
    expect((await evaluateCheck(absentCheck, listRunner([pod('a', 0)]))).passed).toBe(false);
    expect((await evaluateCheck(absentCheck, listRunner([]))).passed).toBe(true);

    const noResRunner: NodeRunner = async () => ({ code: 1, stdout: '', stderr: 'No resources found in lab-app namespace.\n' });
    expect((await evaluateCheck(absentCheck, noResRunner)).passed).toBe(true);
    expect((await evaluateCheck(existsCheck, noResRunner)).passed).toBe(false);
  });

  it('evaluates per-item jsonpath with equals and matches', async () => {
    const selTarget = { kind: 'Pod', namespace: 'lab-app', selector: { app: 'web' } };
    const eqCheck = resourceCheck({ jsonpath: '{.status.containerStatuses[0].restartCount}', equals: 0 }, selTarget);

    expect((await evaluateCheck(eqCheck, listRunner([pod('a', 0), pod('b', 0)]))).passed).toBe(true);

    const oneFail = await evaluateCheck(eqCheck, listRunner([pod('a', 0), pod('b', 2)]));
    expect(oneFail.passed).toBe(false);
    expect(oneFail.message).toContain('b');
    expect(oneFail.message).toContain('2');

    const zeroItems = await evaluateCheck(eqCheck, listRunner([]));
    expect(zeroItems.passed).toBe(false);
    expect(zeroItems.message).toContain('No Pod');

    const matchCheck = resourceCheck({ jsonpath: '{.metadata.name}', matches: '^web-' }, selTarget);
    expect((await evaluateCheck(matchCheck, listRunner([pod('web-1', 0), pod('web-2', 0)]))).passed).toBe(true);
    expect((await evaluateCheck(matchCheck, listRunner([pod('web-1', 0), pod('db-1', 0)]))).passed).toBe(false);
  });

  it('fails closed on missing leaf, empty wildcard list, or non-scalar value', async () => {
    const selTarget = { kind: 'Pod', namespace: 'lab-app', selector: { app: 'web' } };
    const wildcardCheck = resourceCheck({ jsonpath: '{.status.containerStatuses[*].restartCount}', equals: 0 }, selTarget);

    const mixed = {
      kind: 'Pod',
      metadata: { name: 'mixed' },
      status: { containerStatuses: [{ restartCount: 0 }, { name: 'no-count' }] },
    };
    const resMixed = await evaluateCheck(wildcardCheck, listRunner([mixed]));
    expect(resMixed.passed).toBe(false);
    expect(resMixed.message).toContain('missing');

    const emptyList = { kind: 'Pod', metadata: { name: 'empty' }, status: { containerStatuses: [] } };
    expect((await evaluateCheck(wildcardCheck, listRunner([emptyList]))).passed).toBe(false);

    const nonScalar = resourceCheck({ jsonpath: '{.status.containerStatuses[0]}', matches: '.*' }, selTarget);
    const resObj = await evaluateCheck(nonScalar, listRunner([pod('a', 0)]));
    expect(resObj.passed).toBe(false);
    expect(resObj.message).toContain('not a single value');
  });

  it('marks kubectl infra failures, unreadable JSON, and invalid regex/jsonpath as error: true', async () => {
    const check = resourceCheck({ jsonpath: '{.status.phase}', equals: 'Running', failMessage: 'custom fail' });

    const exit127 = await evaluateCheck(check, async () => ({ code: 127, stdout: '', stderr: 'not found' }));
    expect(exit127.error).toBe(true);
    expect(exit127.message).not.toBe('custom fail');

    const badConn = await evaluateCheck(check, async () => ({
      code: 1,
      stdout: '',
      stderr: 'The connection to the server 127.0.0.1:6443 was refused',
    }));
    expect(badConn.error).toBe(true);

    const badJson = await evaluateCheck(check, async () => ({ code: 0, stdout: '{bad', stderr: '' }));
    expect(badJson.error).toBe(true);

    const badJp = resourceCheck({ jsonpath: '.status.phase', equals: 'Running' });
    const badJpRes = await evaluateCheck(badJp, async () => ({ code: 0, stdout: '{"status":{}}', stderr: '' }));
    expect(badJpRes.error).toBe(true);
  });

  it('evaluates resource checks inside evaluateChecks sequentially', async () => {
    const checks: Check[] = [
      resourceCheck({ exists: true }, { kind: 'Namespace', name: 'lab-app' }),
      resourceCheck({ jsonpath: '{.status.phase}', equals: 'Running' }),
    ];
    const evalRes = await evaluateChecks(checks, async (_node, argv) => {
      if (argv.includes('Namespace')) {
        return { code: 0, stdout: '{"kind":"Namespace"}', stderr: '' };
      }
      return { code: 0, stdout: '{"status":{"phase":"Running"}}', stderr: '' };
    });
    expect(evalRes.allPassed).toBe(true);
    expect(evalRes.checks).toHaveLength(2);
  });

  it('jsonpath ignores inherited Object.prototype properties', () => {
    expect(evaluateJsonPath('{.metadata.constructor}', { metadata: {} })).toEqual([]);
    expect(evaluateJsonPath('{.spec.hasOwnProperty}', { spec: {} })).toEqual([]);
    expect(evaluateStrict('{.spec.hasOwnProperty}', { spec: {} })).toEqual({
      ok: true,
      values: [],
      missing: 1,
    });
  });

  it('treats unknown resource type NotFound (without object name) and stdout null as infra errors', async () => {
    const absentCheck = resourceCheck({ absent: true }, { kind: 'BogusKind', name: 'my-pod', namespace: 'lab-app' });
    const unknownKindRes = await evaluateCheck(absentCheck, async () => ({
      code: 1,
      stdout: '',
      stderr: 'Error from server (NotFound): the server could not find the requested resource\n',
    }));
    expect(unknownKindRes.passed).toBe(false);
    expect(unknownKindRes.error).toBe(true);

    const nullStdoutRes = await evaluateCheck(absentCheck, async () => ({
      code: 0,
      stdout: 'null\n',
      stderr: '',
    }));
    expect(nullStdoutRes.passed).toBe(false);
    expect(nullStdoutRes.error).toBe(true);
  });

  it('matches NotFound strictly by quoted "<name>" not found (not substring match)', async () => {
    const absentCheck = resourceCheck({ absent: true }, { kind: 'Pod', name: 'web', namespace: 'lab-app' });
    const otherNameRes = await evaluateCheck(absentCheck, async () => ({
      code: 1,
      stdout: '',
      stderr: 'Error from server (NotFound): pods "web-other" not found\n',
    }));
    expect(otherNameRes.passed).toBe(false);
    expect(otherNameRes.error).toBe(true);

    const exactNameRes = await evaluateCheck(absentCheck, async () => ({
      code: 1,
      stdout: '',
      stderr: 'Error from server (NotFound): pods "web" not found\n',
    }));
    expect(exactNameRes.passed).toBe(true);
    expect(exactNameRes.error).toBeUndefined();
  });
});
