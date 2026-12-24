import { afterAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newestModel } from '../lib/model-families';
import { ROOT, SMALL_PLAN, autoplan, env } from './helpers/autoplan-run-fixture';

const scratch = mkdtempSync('/tmp/gstack-autoplan-route-');
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
function fixture(name: string, route?: { model?: string; effort?: string }) {
  const cwd = join(scratch, name);
  mkdirSync(cwd);
  const init = spawnSync('git', ['init', '-q', '-b', 'main'], { cwd, timeout: 10_000 });
  expect(init.status, String(init.stderr)).toBe(0);
  const log = join(cwd, 'argv');
  const state = join(cwd, 'state');
  mkdirSync(state);
  writeFileSync(join(cwd, '.gstack-policy.json'), JSON.stringify({ routing: { models: { 'outside-voice': { autoplan: route } } } }));
  writeFileSync(join(cwd, 'codex'), `#!/bin/sh
case "$1" in
  --version) printf '%s\n' 'codex-cli 0.180.0'; exit 0 ;;
  exec)
    printf '%s\n' "$@" >> "$CODEX_ARGV"
    out=; prev=
    for arg do [ "$prev" != -o ] || out=$arg; prev=$arg; done
    [ -n "$out" ] || exit 1
    sed -n '/^INPUT: plan /p' | tail -1 > "$out"
    printf 'I read the plan.\n\n\`\`\`gstack-findings\n\`\`\`\n' >> "$out"
    printf '%s\n' '{"type":"turn.completed"}'
    ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  const fixtureEnv = env({
    PATH: `${cwd}:${process.env.PATH}`, CODEX_ARGV: log, CODEX_HOME: state, GSTACK_HOME: state, GSTACK_STATE_ROOT: state,
    GSTACK_ACTIVE_HOST: 'claude', GSTACK_CODEX_MODEL: '', GSTACK_CODEX_EFFORT: '', GSTACK_CAPY: '', GSTACK_NO_VOICE: '', CODEX_MODE: '',
  });
  const plan = join(scratch, `${name}.md`);
  writeFileSync(plan, SMALL_PLAN.replace('## Review record', `## Alternatives
Keep the current retry interval.

## Trade-offs
Backoff reduces service load and increases retry latency.

## What can't be undone
Nothing. Revert to restore the current schedule.

## What's still uncertain
Whether the cap is long enough in production.

## Review record`));
  return { cwd, log, env: fixtureEnv, plan, out: join(scratch, `${name}-out`) };
}

test('a plan-review voice with no policy model selects the newest Astra', () => {
  const f = fixture('default-voice');
  const result = spawnSync(join(ROOT, 'bin/gstack-codex-probe'), ['select-model', 'exec', '--role', 'plan-review'], {
    cwd: f.cwd, env: { ...f.env, GSTACK_CODEX_VOICE: 'plan-review', GSTACK_CODEX_VOICE_DEFAULT: 'medium' },
    encoding: 'utf8', timeout: 15_000,
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain(`CODEX_SEL: ${newestModel('astra')}\n`);
});

test.each([
  ['default', undefined, newestModel('astra'), 'high'],
  ['policy', { model: 'gpt-6.2-sol', effort: 'medium' }, 'gpt-6.2-sol', 'medium'],
] as const)('autoplan single Codex read uses %s model and effort', (name, route, model, effort) => {
  const f = fixture(name, route);
  const result = autoplan(['run', '--out', f.out, '--plan', f.plan, '--native-model', newestModel('opus'), '--runner', 'codex-cli'], f);
  expect(result.status, result.stderr + result.stdout).toBe(0);
  const argv = readFileSync(f.log, 'utf8').trim().split('\n');
  expect(argv.filter(arg => arg === 'exec')).toHaveLength(1);
  expect(argv).toContain(`model=${model}`);
  expect(argv).toContain(`model_reasoning_effort=${effort}`);
});

test.each(['xhigh', 'max', 'ultra'])('autoplan refuses policy effort %s before invoking Codex', (effort) => {
  const f = fixture(effort, { effort });
  const result = autoplan(['run', '--out', f.out, '--plan', f.plan, '--native-model', newestModel('opus'), '--runner', 'codex-cli'], f);
  expect(result.status, result.stderr).toBe(3);
  expect(result.stderr).toContain('POLICY_INVALID');
  expect(() => readFileSync(f.log, 'utf8')).toThrow();
});
