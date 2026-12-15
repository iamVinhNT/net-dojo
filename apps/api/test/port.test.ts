import { describe, it, expect } from 'vitest';
import { DEFAULT_PORT, ALLOWED_HOST } from '../src/server/index.js';

describe('API address (D4)', () => {
  it('defaults to 127.0.0.1:4100', () => {
    expect(ALLOWED_HOST).toBe('127.0.0.1');
    expect(DEFAULT_PORT).toBe(4100);
  });
});
