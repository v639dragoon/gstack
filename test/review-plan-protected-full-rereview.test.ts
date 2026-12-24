/** The full-round planner and dispatcher must cover protected edits before a release can continue. */
import { expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { readManifest } from '../lib/review-pass';
import { runScriptSync } from '../lib/script-invocation';
import { gitArgvIn } from './helpers/scratch-repo';
import { lineOf, RELEASE, shipFixture } from './helpers/ship-bin-fixture';

const ROOT = path.join(import.meta.dir, '..');
const AUTH = 'lib/auth/access.ts';
const CHARGE = 'src/charge.ts';
const SOURCE = 'export const spendCapUsd = 25;\nexport function charge(amountUsd: number) { if (amountUsd > spendCapUsd) throw new Error("over cap"); return amountUsd; }\n';

function fixture() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'protected-review-'));
  const repo = path.join(temp, 'repo');
  fs.mkdirSync(repo);
  const env = { ...process.env, GSTACK_STATE_ROOT: path.join(temp, 'state'), GSTACK_APPROVALS_DIR: path.join(temp, 'approvals'), GSTACK_APPROVALS_MIRROR: '0', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => {
    const result = gitArgvIn(repo, args, 10_000, env);
    if (result.status !== 0) throw new Error(result.stderr?.toString());
    return result.stdout.toString().trim();
  };
  const commit = (file: string, contents: string) => {
    const target = path.join(repo, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
    git('add', '--', file);
    git('commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-qb', 'main');
  commit('README.md', '# Fixture\n');
  const base = commit('.gstack-policy.json', JSON.stringify({ version: 1, routing: { repair_cycles: { AB: 2, CD: 2 } } }));
  git('checkout', '-qb', 'feature');
  commit(CHARGE, SOURCE);
  const reviewed = commit('src/caller.ts', 'export const caller = true;\n');
  const run = (name: string, args: string[]) =>
    runScriptSync(path.join(ROOT, 'bin', name), args, { cwd: repo, env, encoding: 'utf8', timeout: 30_000 });
  const budget = () => {
    const result = run('gstack-diff-manifest', ['main', 'protected']);
    expect(result.status, result.stderr).toBe(0);
    const file = /^MANIFEST_PATH=(.+)$/m.exec(result.stdout)![1]!;
    const plan = run('gstack-review-budget', ['plan', file, '--cycle', '0']);
    expect(plan.status, plan.stderr).toBe(0);
  };
  const planFlags = ['--base', 'main', '--last', 'full', '--gate-tagged', '0', '--range-base', reviewed, '--adversarial-ran', '--run-id', 'protected', '--cycle', '0'];
  const plan = (...flags: string[]) => {
    budget();
    const result = run('gstack-review-plan', [...planFlags, ...flags, '--json']);
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  };
  const rule = (file: string, head: string) => {
    const result = run('gstack-approvals', ['rule', '--finding', `edit:${file}`, '--head', head, '--reason', 'one-line edit after review', '--words', 'ship it with a note', '--by', 'Fixture Captain']);
    expect(result.status, result.stderr).toBe(0);
  };
  return { temp, base, reviewed, commit, run, rule, planFlags, plan, cleanup: () => fs.rmSync(temp, { recursive: true, force: true }) };
}

// Value: protects=an authorization edit and its later caller fix require the full diff on the real upstream round path;
// fails_when=the planner accepts a scoped/targeted review or the dispatcher honors a fix-only diff-base;
// seam=gstack-review-plan and gstack-review-dispatch; no_claim=what the readers find.
test('a protected fix gets a full pass even when the dispatcher is given a fix-only base', () => {
  const f = fixture();
  try {
    f.commit(AUTH, 'export const authorized = true;\n');
    f.commit('src/caller.ts', 'export const caller = false;\n');
    expect(f.plan('--pass', '1', '--fixed-below')).toMatchObject({ risky_full_review: true, depth: 'full', next: { step: 'full' } });
    const out = path.join(f.temp, 'pass');
    const dispatch = f.run('gstack-review-dispatch', ['pass', '--base', 'main', '--pass', 'fix', '--out', out, '--diff-base', f.reviewed, '--', ...f.planFlags, '--pass', '1', '--fixed-below']);
    expect(dispatch.status, dispatch.stderr).toBe(0);
    expect(readManifest(path.join(out, 'pass-manifest.json')).diff_base).toBe(f.base);
  } finally {
    f.cleanup();
  }
}, 30_000);

// Value: protects=post-review approval or a ruled note cannot clear an auth edit after the final round;
// fails_when=the same targeted-only outcome covers an ordinary money edit and an auth edit;
// seam=gstack-review-plan --post-review and the real ruling command; no_claim=receipt generation.
test('an ordinary edit can be ruled while a protected edit requires a whole diff read or stops at the repair limit', () => {
  for (const protectedPath of [false, true]) {
    const f = fixture();
    try {
      const file = protectedPath ? AUTH : CHARGE;
      const head = f.commit(file, protectedPath ? 'export const authorized = true;\n' : SOURCE.replace('25', '30'));
      const approved = protectedPath ? f.plan('--post-review', '--pass', '1') : undefined;
      f.rule(file, head);
      const plan = f.plan('--post-review', '--pass', '3');
      if (protectedPath) {
        expect(plan.next.step).toBe('stop');
        expect(plan).toMatchObject({ risky_full_review: true, next: { reason: expect.stringContaining('repair cycles exhausted') }, dispatches: [] });
        expect(approved).toMatchObject({ risky_full_review: true, depth: 'full', next: { step: 'full' } });
      } else expect(plan).toMatchObject({ next: { step: 'done' }, dispatches: [] });
    } finally {
      f.cleanup();
    }
  }
}, 30_000);

// Value: protects=Step 16 applies the full-review floor to ruled authorization edits;
// fails_when=a ruling turns the path into a note that can carry the prior review;
// seam=gstack-ship-release finish with real gstack-approvals ruling; no_claim=receipt generation.
test('Step 16 routes a ruled protected edit to the existing full-review stop', () => {
  const f = shipFixture({ [AUTH]: 'export const authorized = true;\n' });
  try {
    const env = { GSTACK_APPROVALS_DIR: path.join(f.root, 'approvals'), GSTACK_APPROVALS_MIRROR: '0' };
    const run = (name: string, args: string[]) => f.run(path.join(ROOT, 'bin', name), args, env);
    const reviewed = run('gstack-wtree', []).stdout.trim();
    const reviewedBase = f.git('merge-base', 'origin/main', 'HEAD').stdout.trim();
    const post = path.join(f.root, 'post.json');
    expect(run('gstack-docs-candidate', ['snapshot', '--out', post, '--audit-id', 'a1', '--mode', 'edit', '--base', 'main', '--docs', 'README.md']).status).toBe(0);
    f.write({ [AUTH]: 'export const authorized = false;\n' });
    f.commit('late authorization edit');
    const head = f.git('rev-parse', 'HEAD').stdout.trim();
    expect(run('gstack-approvals', ['rule', '--finding', `edit:${AUTH}`, '--head', head, '--reason', 'approved late edit', '--words', 'ship it with a note', '--by', 'Fixture Captain']).status).toBe(0);
    const result = f.run(RELEASE, ['finish', '--base', 'main', '--reviewed-tree', reviewed, '--reviewed-base', reviewedBase, '--docs-post', post], env);
    expect(result.status, result.stderr).toBe(3);
    expect(lineOf(result.stdout, 'STOP')).toStartWith(`STOP: behavior, tests or build inputs changed since review (${AUTH})`);
    expect(result.stdout).not.toContain('RULED_EDIT:');
  } finally {
    f.cleanup();
  }
}, 30_000);

// Value: protects=a Step 9 repeat that carries a ruled edit to a protected path still plans review of it;
// fails_when=a ruling turns an auth edit into a note when no --fixed-* or --post-review flag holds;
// seam=gstack-review-plan with the real gstack-approvals ruling; no_claim=Step 16 or the dispatcher.
test('a ruled protected edit in a Step 9 repeat is never planned as a note', () => {
  for (const protectedPath of [false, true]) {
    const f = fixture();
    try {
      const file = protectedPath ? AUTH : CHARGE;
      const head = f.commit(file, protectedPath ? 'export const authorized = true;\n' : SOURCE.replace('25', '30'));
      f.rule(file, head);
      const plan = f.plan('--pass', '2');
      if (protectedPath) {
        expect(plan).toMatchObject({ depth: 'full', risky_full_review: true, next: { step: 'full' } });
        expect(plan.next.reason).not.toContain('ruled a note');
      } else expect(plan).toMatchObject({ next: { step: 'done', reason: expect.stringContaining('ruled a note') } });
    } finally {
      f.cleanup();
    }
  }
}, 30_000);
