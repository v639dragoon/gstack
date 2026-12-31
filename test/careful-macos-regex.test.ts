/**
 * macOS's regexec can read in front of its own memory (tre_reset_last_matched_branches). It crashes only when that memory
 * sits at the edge of a region, about 1 run in 80 for the pattern this was found with, and bash 3.2 then hangs in its crash
 * handler: /careful never answers. Apple's guard malloc puts every block at such an edge, so the same read fails each time.
 * This gives every pattern /careful really uses on SQL deletes to regexec that way. bash itself cannot run under guard
 * malloc (macOS strips the setting from system programs), so a small C program calls regexec as bash does.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { usePrivateStateRoot } from './helpers/private-state-root';

const CHECK = path.resolve(import.meta.dir, '..', 'careful', 'bin', 'check-careful.sh');
const GUARD = '/usr/lib/libgmalloc.dylib';
const state = usePrivateStateRoot();
const canRun = process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'clang'], { timeout: 20_000 }).status === 0;

const PROGRAM = `#include <regex.h>
#include <stdio.h>
#include <stdlib.h>
static char *text(const char *p) { FILE *f = fopen(p, "r"); char *b = calloc(1, 1 << 20); if (!f) exit(9); fread(b, 1, (1 << 20) - 1, f); return b; }
int main(int c, char **v) {
  regex_t r; char *p = text(v[1]), *s = text(v[2]);
  if (regcomp(&r, p, REG_EXTENDED)) return 8;
  regmatch_t *m = malloc((r.re_nsub + 1) * sizeof *m);
  puts(regexec(&r, s, r.re_nsub + 1, m, 0) ? "no match" : "match");
  return 0;
}
`;

let dir = '';
beforeAll(() => {
  if (!canRun) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-regex-'));
  fs.writeFileSync(path.join(dir, 'rx.c'), PROGRAM);
  const built = spawnSync('xcrun', ['clang', '-o', path.join(dir, 'rx'), path.join(dir, 'rx.c')], { encoding: 'utf8', timeout: 60_000 });
  if (built.status !== 0) throw new Error(built.stderr);
});
afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

function regexec(pattern: string, text: string) {
  fs.writeFileSync(path.join(dir, 'pattern'), pattern);
  fs.writeFileSync(path.join(dir, 'text'), text);
  const run = spawnSync(path.join(dir, 'rx'), [path.join(dir, 'pattern'), path.join(dir, 'text')], {
    encoding: 'utf8', timeout: 20_000, env: { DYLD_INSERT_LIBRARIES: GUARD, MALLOC_PROTECT_BEFORE: '1' },
  });
  return run.signal ?? (run.status === 0 ? run.stdout.trim() : `exit ${run.status}`);
}

/** Every [[ text =~ pattern ]] the hook really evaluated for this command, from its own trace. A stuck run is tried again. */
function patternsFor(command: string): { pattern: string; text: string }[] {
  for (let attempt = 0; attempt < 5; attempt++) {
    const run = spawnSync('/bin/bash', ['-x', CHECK], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL',
      env: { ...process.env, GSTACK_HOME: state.dir, PS4: '+@@ ' },
    });
    if (run.status !== 0) continue;
    return run.stderr.split(/^\++@@ /m).flatMap(record => {
      const found = /^\[\[ ([\s\S]*) =~ ([\s\S]*) \]\]\n?$/.exec(record);
      return found ? [{ text: found[1]!, pattern: found[2]! }] : [];
    });
  }
  throw new Error(`check-careful.sh never answered on: ${command}`);
}

describe.skipIf(!canRun)("macOS's regexec under guard malloc", () => {
  test('the guard does catch the read: a joined pattern of the kind that hung fails', () => {
    const seen = patternsFor('sqlite3 shop.db "delete from customers"').map(p => p.pattern).filter(p => p.includes('delete'));
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(regexec(seen.slice(0, 2).join('|'), 'sqlite3 shop.db "delete from customers"')).toBe('SIGSEGV');
  }, 60_000);

  test.each([
    'sqlite3 shop.db "DELETE FROM customers"',
    `sqlite3 shop.db "DELETE FROM customers WHERE status = 'suspended'"`,
    'psql -c "delete orders"',
    'mysql -e "delete low_priority quick from public.x as y using z where 1"',
    'psql <<X\nexplain delete from t;\ndelete a, b from t;\ndelete t where 1;\nX',
    'echo "DELETE FROM customers"',
  ])('no pattern used on %j reads outside its memory', command => {
    const seen = patternsFor(command);
    expect(seen.some(p => p.pattern.includes('delete'))).toBe(true);
    const bad = seen.filter(p => !['match', 'no match', 'exit 8'].includes(regexec(p.pattern, p.text)));
    expect(bad.map(p => p.pattern.slice(0, 120))).toEqual([]);
  }, 60_000);
});
