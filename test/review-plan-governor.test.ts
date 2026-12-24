/** Integration: governor additions and opt-in D3 selection reach the real builder and collector. No model calls. */
import { expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readManifest } from '../lib/review-pass';
import { readLedger } from '../lib/review-ledger';
const root = path.resolve(import.meta.dir, '..');

function fixture(tier: string, passes: Record<string, boolean>) {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-gov-')));
  const repo = path.join(temp, 'repo'), state = path.join(temp, 'state'), out = path.join(temp, 'packets');
  fs.mkdirSync(repo); fs.mkdirSync(state);
  const env = { ...process.env, GSTACK_STATE_ROOT: state, GSTACK_PROJECT_SLUG: 'fixture', GSTACK_PLANS_DIR: path.join(temp, 'plans'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => {
    const r = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8', timeout: 10_000 });
    expect(r.status, r.stderr).toBe(0);
  };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid'); git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, '.gstack-policy.json'), JSON.stringify({ version: 1, routing: { passes } }));
  fs.writeFileSync(path.join(repo, 'main.ts'), 'export const x = 1;\n');
  git('add', '.'); git('commit', '-qm', 'base'); git('checkout', '-qb', 'feature');
  fs.writeFileSync(path.join(repo, 'main.ts'), Array.from({ length: 80 }, (_, i) => `export const x${i} = ${i};`).join('\n') + '\n');
  git('add', '.'); git('commit', '-qm', 'feature');
  const manifest = path.join(temp, 'governor.json');
  fs.writeFileSync(manifest, JSON.stringify({ run_id: 'integration', base: 'main', files: [{ path: 'main.ts', additions: 80, deletions: 1 }], scope: {}, policy: { path: '.gstack-policy.json' }, routing: {
    risk_tier: tier, tier_rule: 'fixture', tier_source: 'policy', auth_surface_matches: [], d_surface_matches: [], load_bearing_doc_matches: [], doc_impact_matches: [], outcome: { present: false },
  } }));
  const run = (bin: string, args: string[]) => spawnSync(path.join(root, 'bin', bin), args, { cwd: repo, env, encoding: 'utf8', timeout: 30_000 });
  const planned = run('gstack-review-budget', ['plan', manifest, '--host', 'codex']);
  expect(planned.status, planned.stderr).toBe(0);
  const flags = ['--base', 'main', '--gate-tagged', '0', '--run-id', 'integration', '--cycle', '0'];
  const plan = run('gstack-review-plan', [...flags, '--json']);
  expect(plan.status, plan.stderr).toBe(0);
  return { temp, repo, env, git, out, run, flags, plan: JSON.parse(plan.stdout), cleanup: () => fs.rmSync(temp, { recursive: true, force: true }) };
}

test('the red team and Codex floor are the only readers even with retired switches enabled', () => {
  const f = fixture('D', { native_adversarial: true, upstream_specialists: true, upstream_structured: true, codex_challenge: true });
  try {
    expect(f.plan.dispatches.map((d: { role: string; name: string }) => [d.role, d.name])).toEqual([
      ['red-team', 'red-team'], ['outside-voice', 'codex-structured'],
    ]);
    for (const gate of ['upstream-specialist:testing', 'native-adversarial', 'upstream-outside:challenge']) {
      const result = f.run('gstack-review-budget', ['register-upstream', 'integration', gate]);
      expect(result.status).toBe(2);
      expect(result.stdout).toContain('reason=policy-disabled');
    }
  } finally { f.cleanup(); }
}, 30_000);

test('a planned red team dispatch and collection settle exactly that gate', () => {
  const f = fixture('C', {});
  try {
    const mf = path.join(f.out, 'pass-manifest.json');
    const ok = (bin: string, ...args: string[]) => {
      const result = f.run(bin, args);
      expect(result.status, result.stderr + result.stdout).toBe(0);
      return result.stdout;
    };
    ok('gstack-review-dispatch', 'pass', '--base', 'main', '--pass', 'p1', '--out', f.out, '--', ...f.flags, '--lasting-harm');
    expect(f.run('gstack-review-budget', ['complete', 'integration']).stdout).toContain('INCOMPLETE=codex-structured,red-team');
    ok('gstack-review-dispatch', 'stage', '--manifest', mf, '--stage', 'red-team');
    const m = readManifest(mf);
    const red = m.readers.find(r => r.reader === 'red-team')!;
    const output = path.join(f.out, 'red-team.out');
    fs.writeFileSync(output, `REVIEWED_TREE: ${red.tree}\nREVIEW_VERDICT: blocking=0\nNO FINDINGS\n`);
    ok('gstack-review-dispatch', 'sent', '--ledger', m.ledger, '--role', 'red-team', '--sent', red.file!);
    ok('gstack-review-dispatch', 'collect', '--ledger', m.ledger, '--role', 'red-team', '--output', output, '--merged', m.merged);
    expect(readLedger(m.ledger)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'governor-collected', gate: 'red-team', verdict: 'clean' })]));
    expect(f.run('gstack-review-budget', ['complete', 'integration', '--require-native']).stdout).toContain('INCOMPLETE=codex-structured\n');
  } finally { f.cleanup(); }
}, 30_000);
