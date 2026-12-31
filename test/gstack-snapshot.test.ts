import { afterAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// /gstack-review diffs its repair against this commit, so it must hold what `git stash create` held.
const BIN = join(import.meta.dir, '../bin/gstack-snapshot');
const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function repo(commit = true) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gstack-snapshot-')));
  dirs.push(dir);
  const run = (cmd: string, ...args: string[]) => {
    const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    return { status: r.status, out: (r.stdout ?? '').trim() };
  };
  const git = (...args: string[]) => run('git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args).out;
  git('init', '-q');
  writeFileSync(join(dir, 'a.txt'), 'one\n');
  writeFileSync(join(dir, 'gone.txt'), 'gone\n');
  if (commit) { git('add', '.'); git('commit', '-qm', 'base'); }
  return { dir, run, git };
}

test('holds the tracked files as git stash create does, staged or not, and leaves new files out', () => {
  const { dir, run, git } = repo();
  writeFileSync(join(dir, 'a.txt'), 'two\n');
  git('add', 'a.txt');
  writeFileSync(join(dir, 'a.txt'), 'three\n');
  unlinkSync(join(dir, 'gone.txt'));
  writeFileSync(join(dir, 'new.txt'), 'new\n');
  const before = [git('status', '--porcelain'), git('rev-parse', 'HEAD')];
  const snap = run(BIN).out;
  expect(snap).toMatch(/^[0-9a-f]{40}$/);
  expect(git('rev-parse', `${snap}^{tree}`)).toBe(git('rev-parse', `${git('stash', 'create')}^{tree}`));
  expect(git('diff', '--name-only', snap)).toBe('');
  expect([git('status', '--porcelain'), git('rev-parse', 'HEAD')]).toEqual(before);
  expect(git('stash', 'list')).toBe('');
  writeFileSync(join(dir, 'a.txt'), 'four\n');
  expect(git('diff', '--name-only', snap)).toBe('a.txt');
});

test('prints a commit when nothing changed, and refuses before the first commit', () => {
  const clean = repo();
  expect(clean.git('rev-parse', `${clean.run(BIN).out}^{tree}`)).toBe(clean.git('rev-parse', 'HEAD^{tree}'));
  expect(repo(false).run(BIN)).toEqual({ status: 1, out: '' });
});

test('the review page asks for it and names no stash command', () => {
  const page = readFileSync(join(import.meta.dir, '../review/SKILL.md.tmpl'), 'utf8');
  expect(page).toContain('run `~/.claude/skills/gstack/bin/gstack-snapshot`');
  expect(page).toContain('`gstack-snapshot` now gives `<repaired>`');
  expect(page).not.toContain('git stash');
});
