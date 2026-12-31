import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const bin = resolve(import.meta.dir, '../bin/gstack-ship-child');
let dir: string;
const DENY = [...readFileSync(bin, 'utf8').split('\ndeny=(')[1]!.split('\n)')[0]!.matchAll(/'([^']+)'/g)].map(m => m[1]!);
// The way Claude Code reads a Bash rule: * is any text, everything else is itself.
const denied = (command: string) => DENY.some(rule =>
  new RegExp(`^${rule.slice('Bash('.length, -1).split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's').test(command));

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(child: string, code: string) {
  dir = mkdtempSync(join(tmpdir(), 'gstack-ship-child-test-'));
  const brief = join(dir, 'brief with spaces.md');
  writeFileSync(brief, 'Accept the change when the test passes.\n');
  writeFileSync(join(dir, 'claude'), `#!/bin/sh
printf '%s\\n' "$GSTACK_SHIP_CHILD" "$GSTACK_SESSION_KIND" "$PWD" "$@" > "$TRACE"
cat
exit "$CHILD_EXIT"
`, { mode: 0o700 });
  const trace = join(dir, 'trace');
  const result = spawnSync('bash', [bin, '--brief', brief], {
    cwd: dir,
    env: {
      PATH: `${dir}:${process.env.PATH}`, GSTACK_HOME: dir, GSTACK_SHIP_TOKEN_CAP: '1',
      ...(child ? { GSTACK_SHIP_CHILD: child } : {}),
      TRACE: trace, CHILD_EXIT: code, TMPDIR: dir,
    },
    encoding: 'utf8', timeout: 5_000,
  });
  return { result, trace };
}

for (const code of [0, 23]) {
  test(`a fresh child receives the brief and returns exit ${code}`, () => {
    const { result, trace } = run('', String(code));
    expect(result.status).toBe(code);
    expect(readFileSync(trace, 'utf8').split('\n')).toEqual([
      '1', 'spawned', realpathSync(dir),
      '-p', '--model', 'claude-opus-5-6[1m]', '--permission-mode', 'auto', '--disallowedTools', ...DENY, '',
    ]);
    const log = /^CHILD_LOG: (.+)$/m.exec(result.stdout)?.[1];
    expect(log).toBeDefined();
    expect(readFileSync(log!, 'utf8')).toContain('Accept the change when the test passes.');
  });
}

test('an existing child cannot start another', () => {
  const { result, trace } = run('1', '0');
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('already a ship child');
  expect(() => readFileSync(trace)).toThrow();
});

// A real child was refused each of these on 2026-12-30 (Claude Code 2.1.354), and ran each of the ones below.
test.each([
  'gh pr merge 7 --merge', 'gh pr merge 7 --auto --squash', "bash -c 'gh pr merge 7'", 'GH_TOKEN=x gh pr merge 7',
  'gh pr -R o/r merge 7', 'gh pr --repo o/r merge 7', 'gh api -X PUT repos/o/r/pulls/7/merge',
  "gh api graphql -f query='mutation{mergePullRequest(input:{})}'", "gh api graphql -f query='mutation{enablePullRequestAutoMerge(input:{})}'",
  '~/.claude/skills/gstack/bin/gstack-ship-queue land --pr 7', 'git push origin feature:main', 'git push origin HEAD:refs/heads/main', 'git push origin main',
])('a child cannot merge with: %s', command => {
  expect(denied(command)).toBe(true);
});

test.each([
  'gh pr view 7 --json mergeable,mergeStateStatus', 'gh pr ready 7', 'gh pr create --draft --base main --title t --body-file b.md', 'gh pr checks 7',
  'gstack-post pr-create --draft --base main', 'gstack-land-check --pr 7 --sha abc', 'git push -u origin claude/feature', 'git push --force-with-lease origin claude/main-menu',
  'git merge origin/main', 'git fetch origin main',
])('a child can still run: %s', command => {
  expect(denied(command)).toBe(false);
});
