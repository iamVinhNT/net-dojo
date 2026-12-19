import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDockerRunner, resetDockerRunner } from '../../apps/api/src/docker/index.js';
import type { LoadedLab } from '../../apps/api/src/labs/loader/index.js';
import { LabRuntime, clearSandboxLock } from '../../apps/api/src/labs/runtime/index.js';
import { ProgressStore } from '../../apps/api/src/progress/index.js';
import {
  _resetSessionManagerForTesting,
  startSession,
  stopSession,
} from '../../apps/api/src/terminal/session-manager.js';
import { run as execRun } from '../../apps/api/src/tools/exec.js';
import { run, sandboxFlags, sandboxImage, skipDocker, testName } from './helpers/sandbox.js';

const DROP_ALL_CAPS = [
  '--cap-drop', 'ALL',
  ...['NET_ADMIN', 'SYS_ADMIN', 'SETPCAP', 'NET_RAW', 'NET_BIND_SERVICE', 'SETUID', 'SETGID', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'KILL', 'SYS_CHROOT']
    .flatMap((c) => ['--cap-add', c]),
  '--security-opt', 'no-new-privileges',
];

function makeFixtureLab(): LoadedLab {
  return {
    id: 'fixture-gateway',
    title: 'Fixture Gateway',
    module: 1,
    competencies: ['net.1.routing'],
    kind: 'guided',
    level: 1,
    minutes: 10,
    env: 'sandbox',
    objectives: ['Test'],
    topology: {
      nodes: ['client'],
      links: [],
      addresses: {},
      routes: {},
    },
    setup: { steps: [] },
    checks: [
      {
        id: 'c1',
        description: 'check',
        type: 'exec-output',
        node: 'client',
        argv: ['/bin/true'],
        weight: 1,
        timeoutMs: 5000,
        retryMs: 250,
        equals: '',
      },
    ],
    hints: [],
    dir: '/tmp/fixture',
    lesson: '# Lesson',
    solution: { explanation: 'Done', steps: [] },
  };
}

/** Reads /proc/<pid>/cmdline and /proc/<pid>/comm on the host. */
function readHostProcs(): Array<{ comm: string; cmdline: string }> {
  const procs: Array<{ comm: string; cmdline: string }> = [];
  let entries: string[];
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    return procs;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const raw = fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8');
      if (raw.length > 0) {
        const comm = fs.readFileSync(`/proc/${entry}/comm`, 'utf8').trim();
        procs.push({
          comm,
          cmdline: raw.replace(/\0+$/, '').replace(/\0/g, ' '),
        });
      }
    } catch {
      // Process may have exited between readdir and readFile.
    }
  }
  return procs;
}

describe.skipIf(skipDocker)('AC16: ttyd credential never appears in host docker exec argv', () => {
  const containerName = testName('ttyd-cred');
  const networkName = testName('ttyd-net');
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-ttyd-cred-'));
    const netRes = await run('docker', ['network', 'create', '--driver', 'bridge', '--internal', networkName]);
    expect(netRes.code, netRes.stderr).toBe(0);

    const runRes = await run('docker', [
      'run',
      '-d',
      '--name',
      containerName,
      '--network',
      networkName,
      ...sandboxFlags(DROP_ALL_CAPS),
      sandboxImage(),
    ]);
    expect(runRes.code, runRes.stderr).toBe(0);

    const nsRes = await run('docker', ['exec', containerName, '/usr/sbin/ip', 'netns', 'add', 'client']);
    expect(nsRes.code, nsRes.stderr).toBe(0);
  }, 60_000);

  afterAll(async () => {
    resetDockerRunner();
    _resetSessionManagerForTesting();
    clearSandboxLock();
    await run('docker', ['rm', '-f', containerName]).catch(() => {});
    await run('docker', ['network', 'rm', networkName]).catch(() => {});
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('reads /proc/*/cmdline on the host while creating a session and finds no credential in docker/wrapper argv', async () => {
    clearSandboxLock();
    _resetSessionManagerForTesting();

    const lab = makeFixtureLab();
    const runtime = new LabRuntime({
      getLabs: () => [lab],
      progress: new ProgressStore(path.join(tmpDir, 'progress.json')),
      sandbox: { containerName, startSandbox: async () => {} },
    });
    await runtime.startLab(lab.id);

    const recorded: Array<{ args: string[]; env?: Record<string, string | undefined> }> = [];
    setDockerRunner((cmd, args, opts) => {
      recorded.push({ args: [...args], env: opts?.env ? { ...opts.env } : undefined });
      return execRun(cmd, args, opts);
    });

    const observedProcs = new Map<string, string>();
    let polling = true;
    const pollPromise = (async () => {
      while (polling) {
        for (const proc of readHostProcs()) {
          observedProcs.set(`${proc.comm}\0${proc.cmdline}`, proc.comm);
        }
        await new Promise((r) => setTimeout(r, 5));
      }
    })();

    const session = await startSession('sandbox', 'client', {
      runtime,
      networkName,
    }).finally(() => {
      resetDockerRunner();
    });

    // Capture a final snapshot right after startSession completes.
    for (const proc of readHostProcs()) {
      observedProcs.set(`${proc.comm}\0${proc.cmdline}`, proc.comm);
    }
    polling = false;
    await pollPromise;

    try {
      expect(session.credential).toMatch(/^netdojo:[0-9a-f]{32}$/);

      // AC16: deterministically verify the recorded docker exec -d call passed the credential via env only.
      const wrapperCall = recorded.find(
        (call) =>
          call.args.includes('exec') &&
          call.args.includes('-d') &&
          call.args.includes('/usr/local/lib/net-dojo/ttyd-wrapper'),
      );
      expect(wrapperCall, 'expected recorded docker exec -d ttyd-wrapper call').toBeDefined();
      const envFlagIdx = wrapperCall!.args.indexOf('-e');
      expect(envFlagIdx).toBeGreaterThan(-1);
      expect(wrapperCall!.args[envFlagIdx + 1]).toBe('NET_DOJO_TTYD_CREDENTIAL');
      expect(wrapperCall!.args.some((arg) => arg.includes(session.credential))).toBe(false);
      expect(wrapperCall!.env?.NET_DOJO_TTYD_CREDENTIAL).toBe(session.credential);

      // AC16: prove the /proc probe observed the running ttyd process, and no non-ttyd host process carries the credential.
      const observedList = [...observedProcs.entries()];
      expect(observedList.some(([, comm]) => comm === 'ttyd')).toBe(true);

      // AC16: ttyd 1.7.7 itself keeps -c in its own cmdline inside the container (excluded by comm === 'ttyd').
      // Every other host process (including docker exec and ttyd-wrapper) must never carry the credential.
      const nonTtydWithCred = observedList
        .filter(([key, comm]) => comm !== 'ttyd' && key.includes(session.credential))
        .map(([key]) => key);
      expect(nonTtydWithCred).toEqual([]);
    } finally {
      await stopSession(session.id);
    }
  }, 30_000);
});
