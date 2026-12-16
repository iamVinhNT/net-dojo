import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LoadedLab } from '../../apps/api/src/labs/loader/index.js';
import { LabRuntime, clearSandboxLock } from '../../apps/api/src/labs/runtime/index.js';
import { ProgressStore } from '../../apps/api/src/progress/index.js';
import {
  _resetSessionManagerForTesting,
  startSession,
  stopSession,
} from '../../apps/api/src/terminal/session-manager.js';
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
    });

    // Capture a final snapshot right after startSession completes.
    for (const proc of readHostProcs()) {
      observedProcs.set(`${proc.comm}\0${proc.cmdline}`, proc.comm);
    }
    polling = false;
    await pollPromise;

    try {
      expect(session.credential).toMatch(/^netdojo:[0-9a-f]{32}$/);

      // AC16: prove the probe observed both the docker exec of ttyd-wrapper and the running ttyd process.
      const observedList = [...observedProcs.entries()];
      expect(observedList.some(([key]) => key.includes('ttyd-wrapper'))).toBe(true);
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
