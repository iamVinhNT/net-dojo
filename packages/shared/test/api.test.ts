import { describe, it, expect } from 'vitest';
import { ApiError, ERROR_CODES, HealthResponse, EnvState, JobEvent, KindNodeName, KindNodeView, KindClusterName } from '../src/index.js';

describe('ApiError', () => {
  it('accepts the error envelope', () => {
    const body = { error: { code: 'NOT_FOUND', message: 'Route not found' } };
    expect(ApiError.parse(body)).toEqual(body);
  });

  it('rejects empty fields and extra keys', () => {
    expect(ApiError.safeParse({ error: { code: '', message: 'x' } }).success).toBe(false);
    expect(ApiError.safeParse({ error: { code: 'X', message: '' } }).success).toBe(false);
    expect(ApiError.safeParse({ error: { code: 'X', message: 'x', stack: 's' } }).success).toBe(false);
  });
});

describe('ERROR_CODES', () => {
  it('lists every code of the architecture contract', () => {
    expect(Object.keys(ERROR_CODES).sort()).toEqual(
      [
        'BAD_REQUEST',
        'DOCKER_UNAVAILABLE',
        'ENV_NOT_READY',
        'EXAM_IN_PROGRESS',
        'EXAM_STATE_UNREADABLE',
        'FORBIDDEN_CROSS_SITE',
        'FORBIDDEN_HOST',
        'FORBIDDEN_ORIGIN',
        'IMAGE_PRELOAD_FAILED',
        'INTERNAL_ERROR',
        'INVALID_CONTENT_TYPE',
        'JOB_RUNNING',
        'NOT_FOUND',
        'PAYLOAD_TOO_LARGE',
        'PROGRESS_STATE_UNREADABLE',
        'TOOL_CHECKSUM_MISMATCH',
        'VALIDATION_FAILED',
      ].sort(),
    );
  });
});

describe('HealthResponse', () => {
  it('accepts ok with a version and nothing else', () => {
    expect(HealthResponse.parse({ ok: true, version: '0.1.0' })).toEqual({ ok: true, version: '0.1.0' });
    expect(HealthResponse.safeParse({ ok: false, version: '0.1.0' }).success).toBe(false);
    expect(HealthResponse.safeParse({ ok: true, version: '0.1.0', extra: 1 }).success).toBe(false);
  });
});

describe('stage C contracts (NETDOJO-SPC-003)', () => {
  it('EnvState accepts creating and error with job id and message; old shape still parses', () => {
    expect(EnvState.safeParse({ state: 'absent', imageTag: null, startedAt: null }).success).toBe(true);
    expect(
      EnvState.safeParse({ state: 'creating', imageTag: null, startedAt: null, jobId: '0f8a6c2e-1b3d-4e5f-8a9b-0c1d2e3f4a5b' }).success,
    ).toBe(true);
    expect(EnvState.safeParse({ state: 'error', imageTag: null, startedAt: null, error: 'Image busybox could not be loaded' }).success).toBe(true);
    expect(EnvState.safeParse({ state: 'creating', imageTag: null, startedAt: null, jobId: 'not-a-uuid' }).success).toBe(false);
  });

  it('ApiError can carry the running jobId of JOB_RUNNING', () => {
    expect(ApiError.safeParse({ error: { code: 'JOB_RUNNING', message: 'busy', jobId: '0f8a6c2e-1b3d-4e5f-8a9b-0c1d2e3f4a5b' } }).success).toBe(true);
    expect(ApiError.safeParse({ error: { code: 'JOB_RUNNING', message: 'busy', jobId: 'x' } }).success).toBe(false);
  });

  it('JobEvent has a fixed set of kinds', () => {
    expect(JobEvent.safeParse({ jobId: 'j', seq: 0, kind: 'line', text: 'x' }).success).toBe(true);
    expect(JobEvent.safeParse({ jobId: 'j', seq: 0, kind: 'shell', text: 'x' }).success).toBe(false);
  });

  it.each(['net-dojo-k8s-control-plane', 'net-dojo-k8s-worker', 'net-dojo-k8s-worker2', 'net-dojo-test-k8s-a1b2c3-worker'])(
    'KindNodeName accepts %s',
    (n) => expect(KindNodeName.safeParse(n).success).toBe(true),
  );

  it.each(['kube-dojo-1-37-control-plane', 'net-dojo-k8s', 'net-dojo-k8s-worker;id', 'net-dojo-dind', 'net-dojo-k8s-worker100', 'kind-control-plane'])(
    'KindNodeName rejects %s',
    (n) => expect(KindNodeName.safeParse(n).success).toBe(false),
  );

  it('KindNodeView and KindClusterName are allow-lists', () => {
    expect(KindNodeView.options).toEqual(['nft-ruleset', 'iptables-save', 'ip-route', 'conntrack']);
    expect(KindNodeView.safeParse('bash').success).toBe(false);
    expect(KindClusterName.safeParse('net-dojo-k8s').success).toBe(true);
    expect(KindClusterName.safeParse('kind').success).toBe(false);
  });
});
