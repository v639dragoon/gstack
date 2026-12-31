import { describe, test, expect } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const helper = join(root, 'bin/gstack-version-mode');

describe('gstack-version-mode', () => {
  test('selects mode from current checkout and --repo, including a path with spaces', () => {
    const repo = mkdtempSync(join(tmpdir(), 'version mode '));
    try {
      const run = (args: string[] = []) => execFileSync('bash', [helper, ...args], { cwd: repo, encoding: 'utf8', timeout: 30_000 }).trim();
      expect(run()).toBe('in-branch');
      expect(run(['--repo', repo])).toBe('in-branch');
      mkdirSync(join(repo, 'changelog.d'));
      writeFileSync(join(repo, 'changelog.d/README.md'), 'opt in\n');
      expect(run()).toBe('post-merge');
      expect(run(['--repo', repo])).toBe('post-merge');
      expect(spawnSync('bash', [helper, '--repo'], { encoding: 'utf8', timeout: 30_000 }).status).toBe(2);
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });
});

test('/ship uses the unified release command to choose the changelog path', () => {
  expect(read('ship/SKILL.md')).toContain('gstack-ship-release version --base <base> --bump <micro|patch>');
});
