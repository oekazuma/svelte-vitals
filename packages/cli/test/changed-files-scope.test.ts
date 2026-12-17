import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getChangedFiles } from '../src/changed-files.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function git(args: string[], cwd: string): void {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

function repoWithCommit(): string {
  const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-changed-scope-'));
  dirs.push(dir);
  git(['init'], dir);
  git(['config', 'user.email', 'test@example.com'], dir);
  git(['config', 'user.name', 'Test'], dir);
  writeFileSync(join(dir, 'tracked.txt'), 'one\n');
  writeFileSync(join(dir, 'staged.txt'), 'one\n');
  git(['add', '.'], dir);
  git(['commit', '-m', 'init'], dir);
  return dir;
}

describe('getChangedFiles scoping', () => {
  it('compares against HEAD and includes untracked files when no base is given', () => {
    const repo = repoWithCommit();
    writeFileSync(join(repo, 'tracked.txt'), 'two\n');
    writeFileSync(join(repo, 'fresh.txt'), 'new\n');
    expect(getChangedFiles(repo, {})).toEqual(new Set(['tracked.txt', 'fresh.txt']));
  });

  it('with staged: reports only what is staged, not unstaged edits or untracked files', () => {
    const repo = repoWithCommit();
    writeFileSync(join(repo, 'staged.txt'), 'two\n');
    git(['add', 'staged.txt'], repo);
    writeFileSync(join(repo, 'tracked.txt'), 'two\n');
    writeFileSync(join(repo, 'fresh.txt'), 'new\n');
    expect(getChangedFiles(repo, { staged: true })).toEqual(new Set(['staged.txt']));
  });

  it('returns undefined outside a git repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'svelte-vitals-changed-scope-'));
    dirs.push(dir);
    expect(getChangedFiles(dir, {})).toBeUndefined();
    expect(getChangedFiles(dir, { staged: true })).toBeUndefined();
  });
});
