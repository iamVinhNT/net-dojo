import { describe, it, expect } from 'vitest';
import { LabId, NodeName, EnvName } from '../src/index.js';

const hostile = ['', '../x', 'a/b', 'a b', 'a;rm', 'a\nb', 'a\u0000b', '$(id)', '`id`', '-x', 'A'];

describe('LabId', () => {
  it('accepts valid lab ids', () => {
    for (const id of ['m00-ping', 'lab-1', 'a1b', 'a'.repeat(59)]) {
      expect(LabId.parse(id)).toBe(id);
    }
  });

  it('rejects ids that are too short, too long, upper case or hostile', () => {
    for (const id of ['ab', 'a'.repeat(60), 'Lab-1', '1-lab', ...hostile]) {
      expect(LabId.safeParse(id).success, JSON.stringify(id)).toBe(false);
    }
  });
});

describe('NodeName', () => {
  it('accepts names of 1 to 15 characters starting with a letter', () => {
    for (const name of ['r', 'client', 'router-1', 'i1-web', 'a'.repeat(15)]) {
      expect(NodeName.parse(name)).toBe(name);
    }
  });

  it('rejects the sw- prefix reserved for hidden bridge namespaces (D10)', () => {
    expect(NodeName.safeParse('sw-lan').success).toBe(false);
    expect(NodeName.safeParse('sw-').success).toBe(false);
  });

  it('rejects names longer than 15 characters, upper case or hostile', () => {
    for (const name of ['a'.repeat(16), 'Router', '1router', ...hostile]) {
      expect(NodeName.safeParse(name).success, JSON.stringify(name)).toBe(false);
    }
  });
});

describe('EnvName', () => {
  it('accepts only sandbox, dind and k8s', () => {
    for (const env of ['sandbox', 'dind', 'k8s']) expect(EnvName.parse(env)).toBe(env);
    for (const env of ['host', 'kind', 'SANDBOX', '']) expect(EnvName.safeParse(env).success).toBe(false);
  });
});
