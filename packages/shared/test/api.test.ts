import { describe, it, expect } from 'vitest';
import { ApiError, ERROR_CODES, HealthResponse } from '../src/index.js';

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
        'INTERNAL_ERROR',
        'INVALID_CONTENT_TYPE',
        'NOT_FOUND',
        'PAYLOAD_TOO_LARGE',
        'PROGRESS_STATE_UNREADABLE',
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
