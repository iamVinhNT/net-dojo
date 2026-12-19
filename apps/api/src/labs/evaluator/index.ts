import { NodeName, type Check, type CheckResult, type Lab, type ResourceCheck } from '@net-dojo/shared';
import { assertOwnedName, executeDocker, ProcessError } from '../../docker/index.js';
import {
  evaluate as evaluateJsonPath,
  evaluateStrict,
  formatKubectlScalar,
  validateJsonPath,
} from '../jsonpath/index.js';

export type NodeRunner = (
  node: string,
  argv: string[],
  opts: { timeoutMs: number },
) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface EvaluateOptions {
  disableRetries?: boolean;
  retryIntervalMs?: number;
  maxTotalMs?: number;
}

export interface EvaluationResult {
  allPassed: boolean;
  checks: CheckResult[];
}

export interface CheckCommand {
  node: string;
  argv: string[];
  runnerTimeoutMs: number;
}

const DEFAULT_RETRY_INTERVAL_MS = 500;
const DEFAULT_MAX_TOTAL_MS = 120_000;
const TOOL_TIMEOUT_HEADROOM_MS = 2_000;
const MAX_EXEC_REGEX_INPUT_CHARS = 64 * 1024;
const MAX_RESOURCE_REGEX_PATTERN_CHARS = 200;
const DOCKER_CLIENT_ERROR_RE = /^(Error response from daemon:|Cannot connect to the Docker daemon|error during connect:)/im;

export const KUBECTL_BIN = '/usr/local/bin/kubectl';
export const WORKSTATION_KUBECONFIG_PATH = '/etc/net-dojo/kubeconfig';
export const WORKSTATION_USER = '1000:1000';
export const DEFAULT_DIND_CONTAINER = 'net-dojo-dind';
export const DEFAULT_WORKSTATION_CONTAINER = 'net-dojo-workstation';

function handleDockerExecError(
  err: unknown,
  containerLabel: string,
): { code: number; stdout: string; stderr: string } {
  if (err instanceof ProcessError) {
    if (err.timedOut || err.exitCode === 124 || err.exitCode === 137) {
      throw new Error('Check runner timed out', { cause: err });
    }
    if (err.signal) {
      throw new Error(`Check runner terminated by signal ${err.signal}`, { cause: err });
    }
    if (err.exitCode === 125 || DOCKER_CLIENT_ERROR_RE.test(err.stderr)) {
      throw new Error(`${containerLabel} is unavailable`, { cause: err });
    }
    return { code: err.exitCode, stdout: err.stdout, stderr: err.stderr };
  }
  throw err;
}

/**
 * Production NodeRunner that executes commands inside a lab node via `node-shell`.
 * Wraps `node-shell` in `/usr/bin/timeout -s KILL` inside the container so a timed-out
 * command is killed inside the sandbox rather than orphaned when the host client exits.
 */
export function createDockerNodeRunner(containerName: string): NodeRunner {
  assertOwnedName(containerName);
  return async (node, argv, opts) => {
    const parsedNode = NodeName.safeParse(node);
    if (!parsedNode.success) {
      throw new Error(`Invalid node name: ${node}`);
    }
    const sec = Math.max(1, Math.ceil(opts.timeoutMs / 1000));
    const hostTimeoutMs = Math.max(opts.timeoutMs + 1_000, sec * 1000 + TOOL_TIMEOUT_HEADROOM_MS);
    try {
      const res = await executeDocker(
        [
          'exec',
          containerName,
          '/usr/bin/timeout',
          '-s',
          'KILL',
          String(sec),
          '/usr/local/bin/node-shell',
          parsedNode.data,
          ...argv,
        ],
        { timeoutMs: hostTimeoutMs },
      );
      return { code: res.exitCode, stdout: res.stdout, stderr: res.stderr };
    } catch (err) {
      return handleDockerExecError(err, 'Sandbox container');
    }
  };
}

function createContainerTargetRunner(
  containerName: string,
  expectedTarget: 'dind' | 'workstation',
  user?: string,
): NodeRunner {
  assertOwnedName(containerName);
  return async (node, argv, opts) => {
    if (node !== expectedTarget) {
      throw new Error(`Invalid target '${node}' for ${expectedTarget} runner`);
    }
    const sec = Math.max(1, Math.ceil(opts.timeoutMs / 1000));
    const hostTimeoutMs = Math.max(opts.timeoutMs + 1_000, sec * 1000 + TOOL_TIMEOUT_HEADROOM_MS);
    const execPrefix = user ? ['exec', '--user', user, containerName] : ['exec', containerName];
    const wrappedArgs = [...execPrefix, '/usr/bin/timeout', '-s', 'KILL', String(sec), ...argv];
    try {
      const res = await executeDocker(wrappedArgs, { timeoutMs: hostTimeoutMs });
      if (res.exitCode !== 127) {
        return { code: res.exitCode, stdout: res.stdout, stderr: res.stderr };
      }
    } catch (err) {
      if (!(err instanceof ProcessError && err.exitCode === 127)) {
        return handleDockerExecError(err, `Target container ${containerName}`);
      }
    }

    // Fall back to no wrapper only when /usr/bin/timeout itself is missing (exit 127).
    try {
      const res = await executeDocker([...execPrefix, ...argv], { timeoutMs: opts.timeoutMs });
      return { code: res.exitCode, stdout: res.stdout, stderr: res.stderr };
    } catch (err) {
      return handleDockerExecError(err, `Target container ${containerName}`);
    }
  };
}

/** NodeRunner for `env: dind` labs (`docker exec <containerName> <argv>`). */
export function createDindRunner(containerName = DEFAULT_DIND_CONTAINER): NodeRunner {
  return createContainerTargetRunner(containerName, 'dind');
}

/** NodeRunner for `env: k8s` labs (`docker exec --user 1000:1000 <containerName> <argv>`). */
export function createWorkstationRunner(containerName = DEFAULT_WORKSTATION_CONTAINER): NodeRunner {
  return createContainerTargetRunner(containerName, 'workstation', WORKSTATION_USER);
}

/** Builds the fixed argv and target node for a schema-validated check. */
export function buildCheckCommand(check: Check): CheckCommand {
  const waitSec = Math.max(1, Math.ceil(check.timeoutMs / 1000));
  const toolTimeoutMs = Math.max(check.timeoutMs, waitSec * 1000 + TOOL_TIMEOUT_HEADROOM_MS);

  switch (check.type) {
    case 'resource': {
      const argv: string[] = [
        KUBECTL_BIN,
        '--kubeconfig',
        WORKSTATION_KUBECONFIG_PATH,
        `--request-timeout=${waitSec}s`,
        'get',
        check.resource.kind,
      ];
      if (check.resource.name !== undefined) {
        argv.push(check.resource.name);
      }
      if (check.resource.namespace !== undefined) {
        argv.push('-n', check.resource.namespace);
      }
      if (check.resource.selector !== undefined) {
        const pairs = Object.entries(check.resource.selector)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}=${v}`);
        if (pairs.length > 0) {
          argv.push('-l', pairs.join(','));
        }
      }
      argv.push('-o', 'json');
      return {
        node: 'workstation',
        argv,
        runnerTimeoutMs: check.timeoutMs,
      };
    }
    case 'exec-output':
      return {
        node: check.node,
        argv: [...check.argv],
        runnerTimeoutMs: check.timeoutMs,
      };

    case 'reachable':
      return {
        node: check.from,
        argv:
          check.proto === 'icmp'
            ? ['/usr/bin/ping', '-c', '1', '-W', String(waitSec), check.to]
            : ['/usr/bin/nc', '-z', '-v', '-w', String(waitSec), check.to, String(check.port)],
        runnerTimeoutMs: toolTimeoutMs,
      };

    case 'dns-answer': {
      const argv = ['/usr/bin/dig', '+noall', '+comments', '+answer', `+time=${waitSec}`, '+tries=1'];
      if (check.server !== undefined) {
        argv.push(`@${check.server}`);
      }
      argv.push(check.name, check.rtype);
      return {
        node: check.from,
        argv,
        runnerTimeoutMs: toolTimeoutMs,
      };
    }

    case 'http': {
      const normalizedUrl = new URL(check.url).href;
      return {
        node: check.from,
        argv: [
          '/usr/bin/curl',
          '-sS',
          '--max-time',
          String(waitSec),
          '-o',
          '-',
          '-w',
          '\\n%{http_code}',
          '--',
          normalizedUrl,
        ],
        runnerTimeoutMs: toolTimeoutMs,
      };
    }

    case 'route-via':
      return {
        node: check.from,
        argv: ['/usr/sbin/ip', '-j', 'route', 'get', check.to],
        runnerTimeoutMs: check.timeoutMs,
      };
  }
}

/** Evaluates all checks sequentially in declared order with a bounded total time budget. */
export async function evaluateChecks(
  labOrChecks: Pick<Lab, 'checks'> | readonly Check[],
  runner: NodeRunner,
  options: EvaluateOptions = {},
): Promise<EvaluationResult> {
  const checks = Array.isArray(labOrChecks) ? labOrChecks : (labOrChecks as Pick<Lab, 'checks'>).checks;
  const maxTotalMs = options.maxTotalMs ?? DEFAULT_MAX_TOTAL_MS;
  const totalDeadline = Date.now() + maxTotalMs;
  const results: CheckResult[] = [];

  for (const check of checks) {
    if (Date.now() >= totalDeadline) {
      results.push(infraErrorResult(check, 'Check could not run: evaluation time budget exceeded'));
      continue;
    }
    const result = await evaluateCheck(check, runner, options);
    results.push(result);
  }

  return {
    allPassed: results.every((r) => r.passed),
    checks: results,
  };
}

/** Evaluates a single check, retrying until `retryMs` elapses unless disabled. */
export async function evaluateCheck(
  check: Check,
  runner: NodeRunner,
  options: EvaluateOptions = {},
): Promise<CheckResult> {
  const retryMs = options.disableRetries ? 0 : check.retryMs;
  const intervalMs = options.retryIntervalMs ?? DEFAULT_RETRY_INTERVAL_MS;
  const deadline = Date.now() + retryMs;

  while (true) {
    const attempt = await runSingleAttempt(check, runner);
    if (attempt.passed || attempt.error) {
      return attempt;
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      if (check.failMessage) {
        return { ...attempt, message: check.failMessage };
      }
      return attempt;
    }

    await sleep(Math.min(intervalMs, remaining));
  }
}

async function runSingleAttempt(check: Check, runner: NodeRunner): Promise<CheckResult> {
  const cmd = buildCheckCommand(check);
  let res: { code: number; stdout: string; stderr: string };
  try {
    res = await runner(cmd.node, cmd.argv, { timeoutMs: cmd.runnerTimeoutMs });
  } catch (err) {
    const detail = err instanceof Error ? sanitizeText(err.message) : 'runner error';
    return infraErrorResult(check, `Check could not run: ${detail}`);
  }

  if ((res.code === 64 || res.code === 65) && res.stderr.trimStart().startsWith('node-shell:')) {
    return infraErrorResult(
      check,
      `Check could not run: node-shell exited with code ${res.code}`,
    );
  }

  switch (check.type) {
    case 'exec-output':
      return evalExecOutput(check, res);
    case 'reachable':
      return evalReachable(check, res);
    case 'dns-answer':
      return evalDnsAnswer(check, res);
    case 'http':
      return evalHttp(check, res);
    case 'route-via':
      return evalRouteVia(check, res);
    case 'resource':
      return evalResource(check, res);
  }
}

function evalExecOutput(
  check: Extract<Check, { type: 'exec-output' }>,
  res: { code: number; stdout: string; stderr: string },
): CheckResult {
  if (res.code !== 0) {
    return result(check, false, `Command on ${check.node} exited with code ${res.code}`);
  }
  const trimmed = res.stdout.trim();
  const seen = preview(trimmed);

  if (check.equals !== undefined) {
    const ok = trimmed === check.equals;
    return result(
      check,
      ok,
      ok
        ? `Output on ${check.node} matched '${preview(check.equals)}'`
        : `Expected '${preview(check.equals)}', got '${seen}'`,
    );
  }
  if (check.contains !== undefined) {
    const ok = trimmed.includes(check.contains);
    return result(
      check,
      ok,
      ok
        ? `Output on ${check.node} contains '${preview(check.contains)}'`
        : `Expected output containing '${preview(check.contains)}', got '${seen}'`,
    );
  }
  const re = new RegExp(check.regex!);
  const ok = re.test(trimmed.slice(0, MAX_EXEC_REGEX_INPUT_CHARS));
  return result(
    check,
    ok,
    ok
      ? `Output on ${check.node} matched pattern /${check.regex}/`
      : `Expected output matching /${check.regex}/, got '${seen}'`,
  );
}

function evalReachable(
  check: Extract<Check, { type: 'reachable' }>,
  res: { code: number; stdout: string; stderr: string },
): CheckResult {
  if (res.code === 126 || res.code === 127) {
    return infraErrorResult(check, `Check could not run: probe binary exited with code ${res.code}`);
  }

  let actual: 'reachable' | 'refused' | 'timeout' | 'unreachable';
  if (res.code === 0) {
    actual = 'reachable';
  } else if (check.proto === 'icmp') {
    actual = res.code === 1 ? 'timeout' : 'unreachable';
  } else if (/connection refused/i.test(res.stderr)) {
    actual = 'refused';
  } else if (/timed out|operation timed out/i.test(res.stderr)) {
    actual = 'timeout';
  } else {
    actual = 'unreachable';
  }

  const target = check.proto === 'tcp' ? `${check.to}:${check.port}` : check.to;
  const ok = actual === check.expect;
  return result(
    check,
    ok,
    ok
      ? `${check.proto.toUpperCase()} to ${target} from ${check.from} is ${actual}`
      : `Expected ${check.proto.toUpperCase()} to ${target} from ${check.from} to be ${check.expect}, got ${actual}`,
  );
}

function evalDnsAnswer(
  check: Extract<Check, { type: 'dns-answer' }>,
  res: { code: number; stdout: string; stderr: string },
): CheckResult {
  if (res.code === 126 || res.code === 127) {
    return infraErrorResult(check, `Check could not run: dig exited with code ${res.code}`);
  }
  if (res.code !== 0) {
    return result(check, false, `DNS query for ${check.name} (${check.rtype}) exited with code ${res.code}`);
  }

  const statusMatch = /status:\s*([A-Z]+)/.exec(res.stdout);
  const status = statusMatch?.[1];
  if (!status) {
    return result(check, false, `DNS query for ${check.name} (${check.rtype}) returned unreadable response`);
  }
  if (status !== 'NOERROR' && !(status === 'NXDOMAIN' && check.expect.length === 0)) {
    return result(check, false, `DNS ${check.rtype} for ${check.name}: server returned ${status}`);
  }

  const normalize = (s: string) => s.trim().replace(/\.$/, '');
  const actualSet = new Set(
    res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith(';'))
      .map((line) => normalize(line.replace(/^\S+\s+\d+\s+\S+\s+\S+\s+/, '')))
      .filter((rdata) => rdata.length > 0),
  );
  const expectedSet = new Set(check.expect.map(normalize).filter((line) => line.length > 0));

  const ok =
    actualSet.size === expectedSet.size &&
    [...expectedSet].every((item) => actualSet.has(item));

  const fmt = (set: Set<string>) => (set.size === 0 ? 'no answer' : [...set].sort().join(', '));
  return result(
    check,
    ok,
    ok
      ? `DNS ${check.rtype} for ${check.name} returned ${fmt(actualSet)}`
      : `DNS ${check.rtype} for ${check.name}: expected ${fmt(expectedSet)}, got ${fmt(actualSet)}`,
  );
}

function evalHttp(
  check: Extract<Check, { type: 'http' }>,
  res: { code: number; stdout: string; stderr: string },
): CheckResult {
  if (res.code === 126 || res.code === 127) {
    return infraErrorResult(check, `Check could not run: curl exited with code ${res.code}`);
  }
  const url = new URL(check.url).href;
  if (res.code !== 0) {
    return result(check, false, `HTTP request to ${url} failed (curl exit ${res.code})`);
  }

  const lastNl = res.stdout.lastIndexOf('\n');
  const body = lastNl === -1 ? '' : res.stdout.slice(0, lastNl);
  const codeStr = (lastNl === -1 ? res.stdout : res.stdout.slice(lastNl + 1)).trim();
  const status = Number.parseInt(codeStr, 10);
  if (!Number.isInteger(status)) {
    return result(check, false, `HTTP request to ${url} returned invalid status output`);
  }

  if (check.status !== undefined && status !== check.status) {
    return result(check, false, `HTTP ${url}: expected status ${check.status}, got ${status}`);
  }
  if (check.bodyContains !== undefined && !body.includes(check.bodyContains)) {
    return result(
      check,
      false,
      `HTTP ${url} (status ${status}): body did not contain '${preview(check.bodyContains)}'`,
    );
  }

  return result(check, true, `HTTP ${url} returned status ${status}`);
}

function evalRouteVia(
  check: Extract<Check, { type: 'route-via' }>,
  res: { code: number; stdout: string; stderr: string },
): CheckResult {
  if (res.code === 126 || res.code === 127) {
    return infraErrorResult(check, `Check could not run: ip exited with code ${res.code}`);
  }
  if (res.code !== 0) {
    return result(check, false, `No route to ${check.to} from ${check.from}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    return result(check, false, `Could not parse route output for ${check.to}`);
  }

  if (!Array.isArray(parsed) || parsed.length === 0 || typeof parsed[0] !== 'object' || parsed[0] === null) {
    return result(check, false, `No route entry returned for ${check.to}`);
  }

  const entry = parsed[0] as { gateway?: unknown; dev?: unknown };
  const gotVia = typeof entry.gateway === 'string' ? entry.gateway : undefined;
  const gotDev = typeof entry.dev === 'string' ? entry.dev : undefined;

  if (check.via !== undefined && gotVia !== check.via) {
    return result(
      check,
      false,
      `Route to ${check.to} from ${check.from}: expected via ${check.via}, got ${gotVia ?? 'direct'}`,
    );
  }
  if (check.dev !== undefined && gotDev !== check.dev) {
    return result(
      check,
      false,
      `Route to ${check.to} from ${check.from}: expected dev ${check.dev}, got ${gotDev ?? 'none'}`,
    );
  }

  return result(check, true, `Route to ${check.to} from ${check.from} matched`);
}

function evalResource(
  check: ResourceCheck,
  res: { code: number; stdout: string; stderr: string },
): CheckResult {
  if (res.code === 126 || res.code === 127) {
    return infraErrorResult(check, `Check could not run: kubectl exited with code ${res.code}`);
  }

  const { kind, name, namespace, selector } = check.resource;
  const targetDesc = `${kind}${name ? `/${name}` : ''}${namespace ? ` in namespace '${namespace}'` : ''}`;

  if (name !== undefined) {
    let resource: unknown | null;
    if (res.code !== 0) {
      if (res.stderr.includes('(NotFound)') && res.stderr.includes(`"${name}" not found`)) {
        resource = null;
      } else {
        return infraErrorResult(check, `Check could not run: kubectl get ${targetDesc} exited with code ${res.code}`);
      }
    } else {
      try {
        resource = JSON.parse(res.stdout) as unknown;
      } catch {
        return infraErrorResult(check, `Check could not run: unreadable JSON from kubectl for ${targetDesc}`);
      }
      if (resource === null || typeof resource !== 'object' || Array.isArray(resource)) {
        return infraErrorResult(check, `Check could not run: unexpected JSON from kubectl for ${targetDesc}`);
      }
    }

    if (check.jsonpath !== undefined) {
      const validation = validateJsonPath(check.jsonpath);
      if (!validation.valid) {
        return infraErrorResult(check, `Invalid JSONPath expression '${check.jsonpath}': ${validation.error}`);
      }

      if (!resource) {
        if (check.absent) {
          return result(check, true, `Resource ${targetDesc} is absent as expected`);
        }
        return result(check, false, `Resource ${targetDesc} was not found`);
      }

      const values = evaluateJsonPath(check.jsonpath, resource);

      if (check.exists) {
        const passed = values.length > 0;
        return result(
          check,
          passed,
          passed
            ? `Field at '${check.jsonpath}' exists on ${targetDesc}`
            : `Expected field at '${check.jsonpath}' on ${targetDesc} to exist, but none found`,
        );
      }

      if (check.absent) {
        const passed = values.length === 0;
        return result(
          check,
          passed,
          passed
            ? `Field at '${check.jsonpath}' is absent on ${targetDesc}`
            : `Expected field at '${check.jsonpath}' on ${targetDesc} to be absent, but found: ${values.join(', ')}`,
        );
      }

      if (check.equals !== undefined) {
        const expectedStr = String(check.equals);
        if (values.length === 0) {
          return result(
            check,
            false,
            `Expected field '${check.jsonpath}' on ${targetDesc} to equal '${expectedStr}', but field was not found`,
          );
        }
        const failingValue = values.find((val) => val !== expectedStr);
        const passed = failingValue === undefined;
        return result(
          check,
          passed,
          passed
            ? `Field '${check.jsonpath}' on ${targetDesc} equals '${expectedStr}'`
            : `Expected field '${check.jsonpath}' on ${targetDesc} to equal '${expectedStr}', got '${failingValue}'`,
        );
      }

      if (check.matches !== undefined) {
        const compiled = compileMatches(check);
        if ('id' in compiled) return compiled;

        if (values.length === 0) {
          return result(
            check,
            false,
            `Expected field '${check.jsonpath}' on ${targetDesc} to match pattern '${check.matches}', but field was not found`,
          );
        }
        const failingValue = values.find((val) => !compiled.test(val.slice(0, MAX_EXEC_REGEX_INPUT_CHARS)));
        const passed = failingValue === undefined;
        return result(
          check,
          passed,
          passed
            ? `Field '${check.jsonpath}' on ${targetDesc} matches pattern '${check.matches}'`
            : `Expected field '${check.jsonpath}' on ${targetDesc} to match pattern '${check.matches}', got '${failingValue}'`,
        );
      }
    } else {
      if (check.exists) {
        const passed = resource !== null;
        return result(
          check,
          passed,
          passed ? `Resource ${targetDesc} exists` : `Resource ${targetDesc} does not exist`,
        );
      }

      if (check.absent) {
        const passed = resource === null;
        return result(
          check,
          passed,
          passed
            ? `Resource ${targetDesc} is absent as expected`
            : `Expected resource ${targetDesc} to be absent, but it exists`,
        );
      }
    }
  } else if (selector !== undefined) {
    let items: unknown[];
    if (res.code !== 0) {
      if (/no resources found/i.test(res.stderr)) {
        items = [];
      } else {
        return infraErrorResult(check, `Check could not run: kubectl get ${targetDesc} exited with code ${res.code}`);
      }
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(res.stdout) as unknown;
      } catch {
        return infraErrorResult(check, `Check could not run: unreadable JSON from kubectl for ${targetDesc}`);
      }
      if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { items?: unknown }).items)) {
        return infraErrorResult(check, `Check could not run: unexpected list JSON from kubectl for ${targetDesc}`);
      }
      items = (parsed as { items: unknown[] }).items;
    }

    if (check.jsonpath !== undefined) {
      return evaluateEachItem(check, kind, selector, items);
    }

    if (check.exists) {
      const passed = items.length > 0;
      return result(
        check,
        passed,
        passed
          ? `Found ${items.length} ${kind} matching selector ${JSON.stringify(selector)}`
          : `No ${kind} matching selector ${JSON.stringify(selector)} found`,
      );
    }

    if (check.absent) {
      const passed = items.length === 0;
      return result(
        check,
        passed,
        passed
          ? `No ${kind} matching selector found as expected`
          : `Expected no ${kind} matching selector, but found ${items.length}`,
      );
    }
  }

  return infraErrorResult(check, `Resource check on ${targetDesc} lacked matching assertion criteria`);
}

function compileMatches(check: ResourceCheck): RegExp | CheckResult {
  const pattern = check.matches ?? '';
  if (pattern.length > MAX_RESOURCE_REGEX_PATTERN_CHARS) {
    return infraErrorResult(
      check,
      `Regular expression pattern exceeds ${MAX_RESOURCE_REGEX_PATTERN_CHARS} character limit (${pattern.length} chars)`,
    );
  }
  try {
    return new RegExp(pattern);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return infraErrorResult(check, `Invalid regular expression pattern "${pattern}": ${msg}`);
  }
}

function evaluateEachItem(
  check: ResourceCheck,
  kind: string,
  selector: Record<string, string>,
  items: unknown[],
): CheckResult {
  const jsonpath = check.jsonpath ?? '';
  const probe = evaluateStrict(jsonpath, {});
  if (!probe.ok) {
    return infraErrorResult(check, `Invalid JSONPath expression '${jsonpath}': ${probe.error}`);
  }

  let accepts: (value: string) => boolean;
  let expectation: string;
  if (check.equals !== undefined) {
    const expected = String(check.equals);
    accepts = (value) => value === expected;
    expectation = `equal '${expected}'`;
  } else if (check.matches !== undefined) {
    const compiled = compileMatches(check);
    if ('id' in compiled) return compiled;
    accepts = (value) => compiled.test(value.slice(0, MAX_EXEC_REGEX_INPUT_CHARS));
    expectation = `match pattern '${check.matches}'`;
  } else {
    return infraErrorResult(check, `Resource check on ${kind} with selector lacked equals or matches`);
  }

  const sel = JSON.stringify(selector);
  if (items.length === 0) {
    return result(check, false, `No ${kind} matching selector ${sel} found, so there is nothing to check`);
  }

  for (const [index, item] of items.entries()) {
    const meta = (item as { metadata?: { name?: unknown } } | null)?.metadata;
    const label = `${kind} ${typeof meta?.name === 'string' ? `'${meta.name}'` : `#${index + 1}`}`;
    const found = evaluateStrict(jsonpath, item);
    if (!found.ok) {
      return infraErrorResult(check, `Invalid JSONPath expression '${jsonpath}': ${found.error}`);
    }
    if (found.missing > 0 || found.values.length === 0) {
      return result(
        check,
        false,
        `Field '${jsonpath}' was not found on ${label} (${found.missing > 0 ? `${found.missing} value(s) missing` : 'no value'})`,
      );
    }
    for (const raw of found.values) {
      if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') {
        return result(
          check,
          false,
          `Field '${jsonpath}' on ${label} is not a single value (it is an object, a list or null)`,
        );
      }
      const value = formatKubectlScalar(raw);
      if (!accepts(value)) {
        return result(
          check,
          false,
          `Expected field '${jsonpath}' on ${label} to ${expectation}, got '${value}'`,
        );
      }
    }
  }

  return result(
    check,
    true,
    `Field '${jsonpath}' on all ${items.length} ${kind} matching selector ${sel} satisfies ${check.equals !== undefined ? 'equals' : 'matches'}`,
  );
}

function result(check: Check, passed: boolean, message: string): CheckResult {
  return {
    id: check.id,
    passed,
    weight: check.weight,
    description: check.description,
    message: sanitizeText(message),
  };
}

function infraErrorResult(check: Check, message: string): CheckResult {
  return {
    id: check.id,
    passed: false,
    weight: check.weight,
    description: check.description,
    message: sanitizeText(message),
    error: true,
  };
}

function sanitizeText(s: string): string {
  // Strip ASCII control characters to keep UI/API messages single-line and safe.
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function preview(s: string, max = 120): string {
  const clean = sanitizeText(s.trimStart().slice(0, max * 8));
  return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
