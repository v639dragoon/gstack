import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (name: string) => readFileSync(new URL(`../ship/sections/${name}.md`, import.meta.url), 'utf8');

test('every ship audit Agent declares the Sonnet family', () => {
  for (const name of ['review-army', 'test-coverage', 'plan-completion', 'documentation', 'greptile']) {
    const lines = read(name).split('\n').filter(line => line.includes('subagent_type: "general-purpose"'));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every(line => line.includes('model: "sonnet"'))).toBe(true);
  }
});

test('the governor records the original plan identity, audit attempts and findings', () => {
  const text = read('governor');
  for (const pin of ['RUN_ID, CYCLE, MANIFEST_WTREE', '--inputs-hash', 'gstack-gate-log',
    'gstack-review-budget dispatch', 'gstack-review-budget verdict', 'gstack-review-budget report',
    'gstack-review-budget finding', '--reason "<wrong|intentional|minor|deferred>: <why>"',
    'Fix and verify every affected instance', '--require-audits']) expect(text).toContain(pin);
});

test('the governed pass binds Step 11 on the same tree and advances once', () => {
  expect(read('review-army')).toContain('Only after it clears may you continue: a governed pass that already completed Steps 10 and 11 to Step 11.5, any other pass to Step 10.');
  expect(read('adversarial')).toContain('as PASS_START, bind it as above, then stage voices');
  expect(read('adversarial')).toContain('return to Step 9.4 before editing');
  expect(read('release-prep')).toContain('Governed ships require the Step 11 record on this tree.');
});

test('governed release changes return to the full review route when upstream would use one scoped reader', () => {
  expect(read('verify-and-push')).toContain('A STOP naming a scoped-review packet follows this full route on governed ships.');
  expect(read('pr-body')).toContain('a governed ship follows Step 16 route 1 on the changed tree.');
});

test('deterministic release gates and the missing-outcome warning remain explicit', () => {
  const ship = ['tests', 'test-failure-triage', 'verify-and-push', 'pr-body'].map(read).join('\n');
  expect(ship).toContain('`fail` or `incomplete` blocks: fix, rerun.');
  expect(ship).toContain('do not ship while in-branch failures are red');
  expect(ship).toContain('`DETERMINISTIC_GATES` floor');
  expect(ship).toContain('gitleaks');
  expect(ship).toContain('gstack-post pr-create');
  expect(ship).toContain('## Step 16: Verification Gate');
  expect(read('review-army')).toContain('A failed check is a `CRITICAL` finding.');
  expect(read('review-army')).toContain('A plan check that failed or could not run blocks continuation. Use AskUserQuestion');
  expect(read('governor')).toContain('Outcome metadata missing — treating this slice as FINAL (full release review at tier {TIER}). Set it with: ~/.claude/skills/gstack/bin/gstack-outcome set --id <id> --slice <n> [--final] [--flag-flip]');
});
