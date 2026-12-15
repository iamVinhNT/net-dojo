import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Plan AC8: the pre-commit hook blocks a staged secret and lets a clean commit through.
const hooksDir = path.resolve(import.meta.dirname, '../../.githooks');
let repo: string;

function git(...args: string[]): void {
  execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
}

function commit(file: string, content: string): boolean {
  fs.writeFileSync(path.join(repo, file), content);
  git('add', file);
  try {
    git('commit', '-q', '-m', `add ${file}`);
    return true;
  } catch {
    return false;
  }
}

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'net-dojo-hook-'));
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'hook test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', hooksDir);
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe('pre-commit secret scan', () => {
  it('lets a clean commit through', () => {
    expect(commit('clean.txt', 'hello\n')).toBe(true);
  });

  it('blocks a staged secret', () => {
    // A fake AWS key pair built at run time, so this test file itself holds no secret.
    const id = ['AKIA', 'Z7XQ3M4N5P6R7S2T'].join('');
    const secret = ['wJalrXUtnFEMI', 'K7MDENGbPxRfiCYzEXAMPLEKEYq9'].join('/');
    expect(commit('leak.env', `aws_access_key_id=${id}\naws_secret_access_key=${secret}\n`)).toBe(false);
  });
});
