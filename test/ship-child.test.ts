import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const bin = resolve(import.meta.dir, '../bin/gstack-ship-child');
let dir: string;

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
      '-p', '--model', 'claude-opus-5-6[1m]', '--permission-mode', 'auto', '',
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
