import { afterAll, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { gitArgvIn } from './helpers/scratch-repo';
import { runScriptSync } from '../lib/script-invocation';
import { readManifest } from '../lib/review-pass';
import { readLedger } from '../lib/review-ledger';
import { host, runPass } from './helpers/review-pass-harness';
import { REVIEW_POLICY_KEY_VERSION } from '../lib/ship-policy';

const checkout = path.resolve(import.meta.dir, '..');
const temp = fs.realpathSync(fs.mkdtempSync('/tmp/governed-ship-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

const models = {
  'codex-structured': { C: { model: 'gpt-6.3-astra', effort: 'medium' }, D: { model: 'gpt-6.3-astra', effort: 'high' } },
};

function fixture(label: string, tier: 'A' | 'B' | 'C' | 'D', opts: { untracked?: boolean; codexEffort?: string; missingAstra?: boolean; badVerdict?: boolean; p1?: boolean; hang?: number; platform?: boolean } = {}) {
  const dir = path.join(temp, label);
  const repo = path.join(dir, 'repo'), state = path.join(dir, 'state'), shim = path.join(dir, 'bin');
  for (const d of [repo, state, shim]) fs.mkdirSync(d, { recursive: true });
  const env = {
    ...process.env, GSTACK_STATE_ROOT: state, GSTACK_HOME: state, CODEX_HOME: state, GSTACK_PLANS_DIR: dir,
    GSTACK_APPROVALS_DIR: path.join(dir, 'approvals'), GSTACK_APPROVALS_MIRROR: '0', GSTACK_CAPY: '',
    GSTACK_OFFLINE: '', GSTACK_NO_VOICE: '', CODEX_MODE: '', GSTACK_CODEX_MODEL: '', GSTACK_CODEX_EFFORT: 'xhigh',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', PATH: `${shim}:${process.env.PATH}`,
    REVIEW_CAPTURE: path.join(dir, 'capture'), MISSING_ASTRA: opts.missingAstra ? '1' : '', BAD_VERDICT: opts.badVerdict ? '1' : '', P1_REPLY: opts.p1 ? '1' : '', HANG_READS: String(opts.hang ?? 0),
  };
  const put = (name: string, text: string) => {
    const file = path.join(repo, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const git = (...args: string[]) => {
    const result = gitArgvIn(repo, args, 15_000, env);
    expect(result.status, String(result.stderr)).toBe(0);
    return String(result.stdout).trim();
  };
  const commit = (file: string, text: string) => {
    put(file, text);
    git('add', '--', file);
    git('commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-qb', 'main');
  commit('README.md', '# Scratch fixture\n');
  const policy = JSON.stringify({
    version: 1, load_bearing_docs: ['docs/runbook.md'], auth_surfaces: ['policy-protected/**'], d_surfaces: ['policy-protected/**'], c_surfaces: ['mid-risk/**'],
    routing: { passes: { codex_challenge: false, native_adversarial: false, red_team_loc_trigger: false },
      repair_cycles: { AB: 3, CD: 3 }, models: opts.codexEffort ? { 'codex-structured': { [tier]: { model: 'gpt-6.3-astra', effort: opts.codexEffort } } } : models },
  });
  if (!opts.untracked) commit('.gstack-policy.json', policy);
  if (opts.platform) {
    commit('.gstack/ship-policy.json', JSON.stringify({ min_gstack_version: REVIEW_POLICY_KEY_VERSION, review: { platform: 'on' } }));
    fs.writeFileSync(path.join(shim, 'gh'), `#!/bin/sh
case "$1" in
  pr) echo '{"number":7}' ;;
  api) echo "[[{\\"id\\":99,\\"user\\":{\\"login\\":\\"capy-ai[bot]\\"},\\"commit_id\\":\\"$(git rev-parse HEAD)\\",\\"state\\":\\"COMMENTED\\"}]]" ;;
esac
`, { mode: 0o755 });
  }
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-qb', 'feature');
  const file = tier === 'D' ? 'policy-protected/access.ts' : tier === 'C' ? 'mid-risk/utility.ts' : tier === 'B' ? 'docs/runbook.md' : 'docs/note.md';
  const reviewed = commit(file, tier === 'A' || tier === 'B' ? 'A short operator note.\n' : 'export const ready = true;\n');
  if (opts.untracked) put('.gstack-policy.json', policy);
  fs.writeFileSync(path.join(state, 'auth.json'), '{}');
  fs.writeFileSync(path.join(state, 'config.toml'), 'model = "gpt-6.2-sol"\n');
  const capture = env.REVIEW_CAPTURE;
  fs.mkdirSync(capture);
  fs.writeFileSync(path.join(shim, 'codex'), `#!/bin/sh
case "$1" in
  --version) echo 'codex-cli 0.180.0'; exit 0 ;;
  debug) echo '{"models":[{"slug":"gpt-6.3-astra"},{"slug":"gpt-6.2-sol"}]}'; exit 0 ;;
  exec)
    if [ "$2" != "-" ]; then
      case "$*" in *gpt-6.3-astra*) [ -z "$MISSING_ASTRA" ] || { echo 'model not found' >&2; exit 1; } ;; esac
      echo OK; exit 0
    fi
    n=$(find "$REVIEW_CAPTURE" -name 'argv-*' | wc -l | tr -d ' ')
    printf '%s\n' "$@" > "$REVIEW_CAPTURE/argv-$n"
    cat > "$REVIEW_CAPTURE/stdin-$n"
    [ "$n" -ge "$HANG_READS" ] || exec sleep 15
    out=; prev=
    for arg do [ "$prev" != -o ] || out=$arg; prev=$arg; done
    [ -n "$out" ] || exit 1
    printf 'REVIEWED_TREE: %s %s\n' "$(git rev-parse 'HEAD^{tree}')" "$(git rev-parse --show-toplevel)" > "$out"
    if [ -n "$P1_REPLY" ]; then
      printf '%s\n' 'REVIEW_VERDICT: blocking=1 at=docs/note.md:1' '[P1] docs/note.md:1 — readers cannot use the command — correct it — evidence: missing required argument' 'Recommendation: repair because the documented command fails.' 'VERDICT: FINDINGS' >> "$out"
    else
      printf '%s\n' 'REVIEW_VERDICT: blocking=0' 'NO FINDINGS' 'Recommendation: ship because the candidate has no verified defects.' >> "$out"
      if [ -z "$BAD_VERDICT" ]; then echo 'VERDICT: CLEAN' >> "$out"; fi
    fi
    printf '%s\n' '{"type":"turn.completed"}'
    ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

  const run = (bin: string, args: string[]) =>
    runScriptSync(path.join(checkout, 'bin', bin), args, { cwd: repo, env, encoding: 'utf8', timeout: 35_000 });
  const ok = (bin: string, args: string[]) => {
    const result = run(bin, args);
    expect(result.status, result.stderr + result.stdout).toBe(0);
    return result.stdout;
  };
  const budget = (cycle = 0, extra: string[] = []) => {
    const manifest = ok('gstack-diff-manifest', ['main', 'fixture']);
    const file = manifest.match(/^MANIFEST_PATH=(.*)$/m)![1]!.replace(/^['"]|['"]$/g, '');
    return run('gstack-review-budget', ['plan', file, '--host', 'claude', '--cycle', String(cycle), ...extra]);
  };
  const planFlags = (cycle = 0, extra: string[] = []) => ['--gate-tagged', '0', '--run-id', 'fixture', '--cycle', String(cycle), ...extra];
  const plan = (extra: string[] = [], cycle = 0) => ok('gstack-review-plan', ['--base', 'main', ...planFlags(cycle, extra)]);
  const build = (extra: string[] = [], cycle = 0, override: string[] = []) => {
    const out = path.join(dir, 'pass-' + cycle);
    ok('gstack-review-dispatch', ['pass', '--base', 'main', '--out', out, '--pass', `p${cycle + 1}`, ...override, '--', ...planFlags(cycle, extra)]);
    return path.join(out, 'pass-manifest.json');
  };
  const stage = (manifest: string) => ok('gstack-review-dispatch', ['stage', '--manifest', manifest, '--stage', 'voices']);
  const review = (manifest: string) => run('gstack-review-dispatch', ['governed-voice', '--manifest', manifest, '--native-model', 'gpt-6.2-sol']);
  const ledger = () => fs.readdirSync(path.join(state, 'projects')).flatMap(slug => {
    const file = path.join(state, 'projects', slug, 'budgets', 'fixture.ledger.jsonl');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  });
  return { base, dir, repo, env, capture, run, ok, budget, plan, build, stage, review, ledger, reviewed, commit };
}

const dispatches = (text: string) => text.split('\n').filter(line => line.startsWith('DISPATCH:'));
const codex = (tier: string) => `DISPATCH: outside-voice codex-structured effort=full tier=${tier} routed_effort=${tier === 'D' ? 'high' : 'medium'}`;
const red = (tier: string) => `DISPATCH: red-team red-team effort=full tier=${tier} routed_effort=${tier === 'D' ? 'high' : 'medium'}`;
const planned = (r: ReturnType<ReturnType<typeof fixture>['budget']>) => expect(r.status, r.stderr + r.stdout).toBe(0);

test('B1/B3/B7: tier A docs-only has a pass with exactly one planned reader', () => {
  const f = fixture('docs-a', 'A');
  planned(f.budget());
  const plan = f.plan();
  expect(plan).toContain('REVIEW_CLASS: docs');
  expect(plan).toContain('NEXT: full');
  expect(dispatches(plan)).toEqual([codex('A')]);
  expect(readManifest(f.build()).readers.map(r => r.reader)).toEqual(['outside-voice/codex-structured']);
  for (const gate of ['native-adversarial', 'upstream-specialist:targeted']) {
    const retired = f.run('gstack-review-budget', ['register-upstream', 'fixture', gate, '--cycle', '0']);
    expect(retired.status).toBe(2);
    expect(retired.stdout).toContain('REGISTER=blocked reason=policy-disabled');
  }
}, 30_000);

test('B1: a platform review on the pull request never stands in for Codex', () => {
  const f = fixture('platform', 'A', { platform: true });
  planned(f.budget());
  expect(f.ok('gstack-review-plan', ['--base', 'main', '--gate-tagged', '0'])).toContain('NEXT: platform');
  const plan = f.plan();
  expect(plan).toContain('NEXT: full');
  expect(dispatches(plan)).toEqual([codex('A')]);
}, 30_000);

test('B2: a governed receipt refuses --not-reviewed with the governed fix hint', () => {
  const f = fixture('receipt', 'A');
  const result = f.run('gstack-ship-receipt', ['write', '--not-reviewed', 'revert']);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('requires a governed review pass');
  expect(result.stderr).toContain('Steps 9–11.5');
  expect(result.stderr).toContain('--governed-voice-ledger');
});

test('B5/B7: C adds red team only for lasting harm, never for a gate-class diff alone; D always adds it', () => {
  const c = fixture('class-c', 'C');
  const d = fixture('class-d', 'D');
  planned(c.budget());
  planned(d.budget());
  expect(dispatches(c.plan())).toEqual([codex('C')]);
  expect(dispatches(c.plan(['--lasting-harm']))).toEqual([red('C'), codex('C')]);
  const gate = c.ok('gstack-review-plan', ['--base', 'main', '--gate-tagged', '1', '--run-id', 'fixture', '--cycle', '0']);
  expect(gate).toContain('REVIEW_CLASS: gate');
  expect(dispatches(gate)).toEqual([codex('C')]);
  expect(dispatches(d.plan())).toEqual([red('D'), codex('D')]);
}, 30_000);

test('B3: NEXT voices selects the pending Codex reader once and honors adversarial-ran', () => {
  const f = fixture('next-voices', 'C');
  planned(f.budget());
  const flags = ['--base', 'main', '--gate-tagged', '1', '--run-id', 'fixture', '--cycle', '0', '--pass', '1', '--last', 'full'];
  const pending = f.ok('gstack-review-plan', flags);
  expect(pending).toContain('NEXT: voices');
  expect(dispatches(pending)).toEqual([codex('C')]);
  const completed = f.ok('gstack-review-plan', [...flags, '--adversarial-ran']);
  expect(completed).toContain('NEXT: done');
  expect(dispatches(completed)).toEqual([]);
}, 30_000);

test('B3: the Capy program hands the governed voice to the CLI and resumes its result', async () => {
  const f = fixture('capy-governed', 'A');
  planned(f.budget());
  const out = path.join(f.dir, 'capy-pass');
  const file = path.join(out, 'pass-manifest.json');
  const fakeHost = host(f.repo, { ...f.env, PATH: `${path.join(checkout, 'bin')}:${f.env.PATH}` });
  const input = { base: 'main', out, pass: 'p1', stage: 'voices', laneModel: 'openai/gpt-6.2-sol',
    planFlags: ['--gate-tagged', '0', '--run-id', 'fixture', '--cycle', '0'] };
  const staged = await runPass(fakeHost, input);
  expect(staged).toContain(`NEXT: gstack-review-dispatch governed-voice --manifest '${file}' --native-model 'openai/gpt-6.2-sol'`);
  expect(staged).toMatch(/REVIEW_LOG_START: adversarial-review token=\S+/);
  const started = f.review(file);
  const record = 'OUTSIDE_RECORD: "outside_provider":"codex-cli","outside_model":"gpt-6.2-sol","outside_status":"completed"';
  expect(started.status, started.stderr).toBe(0);
  expect(started.stdout).toContain(record);
  expect(f.review(file).stdout).toContain(record);
  const resumed = await runPass(fakeHost, input);
  expect(resumed).toContain('OUTPUT: outside-voice/codex-structured');
  expect(resumed).toContain('NEXT: judge the voices');
  expect(fakeHost.creates).toEqual([]);
  expect(fs.readdirSync(f.capture).filter(n => n.startsWith('argv-'))).toHaveLength(1);
}, 45_000);

test('B6: a fix at A is read again by Codex alone, with the red team only on lasting harm; protected fix ignores a range-only diff base', () => {
  const f = fixture('protected', 'A');
  planned(f.budget());
  const fix = ['--pass', '1', '--last', 'full', '--fixed-below', '--range-base', f.reviewed, '--adversarial-ran'];
  f.commit('docs/note.md', 'Corrected short operator note.\n');
  planned(f.budget(1));
  expect(dispatches(f.plan(fix, 1))).toEqual([codex('A')]);
  expect(dispatches(f.plan([...fix, '--lasting-harm'], 1))).toEqual([red('A'), codex('A')]);
  f.commit('policy-protected/job.ts', 'export const allowed = true;\n');
  planned(f.budget(2));
  expect(f.plan(fix, 2)).toContain('RISKY_FULL_REVIEW: true');
  expect(readManifest(f.build(fix, 2, ['--diff-base', f.reviewed])).diff_base).toBe(f.base);
}, 45_000);

test('B6: every reader of an ordinary fix pass uses its fix range', () => {
  const f = fixture('fix-range', 'A');
  planned(f.budget());
  f.commit('docs/note.md', 'Corrected operator note.\n');
  planned(f.budget(1));
  const fix = ['--pass', '1', '--last', 'full', '--fixed-below', '--range-base', f.reviewed, '--lasting-harm'];
  const m = readManifest(f.build(fix, 1));
  expect(m.diff_base).toBe(f.reviewed);
  expect(m.readers.map(r => [r.reader, r.diff_base ?? m.diff_base])).toEqual([
    ['red-team', f.reviewed], ['outside-voice/codex-structured', f.reviewed],
  ]);
}, 30_000);

test('a P2 is fix on any pass while rounds are left (--fix-p2), and a note once they are spent', () => {
  const f = fixture('p2-scope', 'C');
  const at = { path: 'mid-risk/utility.ts', line: 1, category: 'reliability', summary: 'finding' };
  const file = path.join(f.dir, 'findings.json');
  fs.writeFileSync(file, JSON.stringify([{ ...at, severity: 'P2', raised_by: 'outside-voice' }, { ...at, severity: 'P2', advisory: true, raised_by: 'outside-voice' }, { ...at, severity: 'P3', raised_by: 'outside-voice' }]));
  const scopes = (...extra: string[]) => (JSON.parse(f.ok('gstack-review-scope', ['classify', '--base', f.base, '--pass', '1', '--policy', 'frozen', '--findings', file, '--json', ...extra])).findings as { scope: string }[]).map(x => x.scope);
  expect(scopes('--fix-p2')).toEqual(['fix', 'note', 'note']);
  expect(scopes()).toEqual(['note', 'note', 'note']);
}, 30_000);

test('the brief quotes the plan that states its acceptance, not newer notes that name the branch, and pass says which file', () => {
  const f = fixture('acceptance', 'A');
  planned(f.budget());
  const plan = (name: string, text: string, minutesOld: number) => {
    const file = path.join(f.dir, name), at = new Date(Date.now() - minutesOld * 60_000);
    fs.writeFileSync(file, text);
    fs.utimesSync(file, at, at);
    return file;
  };
  const pass = (n: string, ...own: string[]) => {
    const out = path.join(f.dir, n), mf = path.join(out, 'pass-manifest.json');
    const args = ['pass', '--base', 'main', '--out', out, '--pass', 'p1', ...own, '--', '--gate-tagged', '0', '--run-id', 'fixture', '--cycle', '0'];
    const r = f.run('gstack-review-dispatch', args);
    if (r.status !== 0) return { refused: true, said: r.stderr, brief: '', again: '' };
    f.stage(mf);
    const brief = fs.readFileSync(readManifest(mf).readers.find(x => x.governor_gate === 'codex-structured')!.file!, 'utf8');
    return { refused: false, said: r.stdout, brief, again: f.ok('gstack-review-dispatch', args) };
  };
  expect(pass('no-plan').said).toContain('ACCEPTANCE: none\n');
  const own = plan('own.md', 'Branch: feature\n\n## Acceptance\n- The note is short.\n\n## Ledger\n- drafted\n', 60);
  plan('earlier.md', 'Branch: feature\n\n## Acceptance\n- An earlier round.\n', 90);
  plan('another-task.md', 'Another task.\n\n## Ledger\n- waits for feature to land\n', 0);
  const found = pass('found');
  expect(found.brief).toContain('- The note is short.');
  for (const other of ['waits for feature to land', 'An earlier round.', '- drafted']) expect(found.brief).not.toContain(other);
  for (const said of [found.said, found.again]) expect(said).toContain(`ACCEPTANCE: ${own}\n`);
  const named = plan('named.md', '# A plan\n\nBackground.\n\n## Acceptance criteria\n- The note names the day.\n\n## Later\n- More.\n', 90);
  const given = pass('given', '--acceptance', named);
  expect(given.said).toContain(`ACCEPTANCE: ${named}\n`);
  expect(given.brief).toContain('- The note names the day.');
  for (const other of ['Background.', '- More.', '- The note is short.']) expect(given.brief).not.toContain(other);
  expect(pass('whole', '--acceptance', plan('whole.md', 'The note fits on one line.\n', 90)).brief).toContain('The note fits on one line.');
  // A started pass keeps its text, so asking it for another file is refused, never ignored.
  expect(pass('given', '--acceptance', own)).toMatchObject({ refused: true, said: expect.stringContaining('new --out') });
  for (const [n, ...own] of [['unnamed', '--acceptance'], ['swallowed', '--acceptance', '--voices']] as const)
    expect(pass(n, ...own)).toMatchObject({ refused: true, said: expect.stringContaining('--acceptance needs a file') });
  // Kept in full, so the same file is still the same file from another folder.
  expect(pass('relative', '--acceptance', path.relative(f.repo, named)).said).toContain(`ACCEPTANCE: ${named}\n`);
  expect(pass('mistyped', '--acceptance', path.join(f.dir, 'nmaed.md'))).toMatchObject({ refused: true, said: expect.stringContaining('nmaed.md') });
}, 60_000);

test('B8: the rendered red-team Agent uses Sonnet in ship and review', () => {
  for (const file of ['ship/sections/review-army.md', 'review/sections/review-army.md']) {
    expect(fs.readFileSync(path.join(checkout, file), 'utf8')).toMatch(/Launch it[^\n]+subagent_type: "general-purpose"[^\n]+model: "sonnet"/);
  }
});

test('an untracked policy leaves upstream docs review scheduling and receipts alone', () => {
  const f = fixture('untracked', 'A', { untracked: true });
  expect(f.ok('gstack-review-plan', ['--policy-status'])).toBe('GOVERNED_REVIEW=false\n');
  expect(dispatches(f.plan())).toEqual(['DISPATCH: red-team red-team effort=full', 'DISPATCH: outside-voice outside-voice effort=host']);
  const receipt = f.run('gstack-ship-receipt', ['write', '--not-reviewed', 'revert']);
  expect(receipt.stderr).not.toContain('requires a governed review pass');
});

test.each([
  ['A', 'gpt-6.2-sol', 'medium'],
  ['B', 'gpt-6.2-sol', 'medium'],
  ['C', 'gpt-6.3-astra', 'medium'],
  ['D', 'gpt-6.3-astra', 'high'],
] as const)('B4: tier %s preserves the brief, sandbox, model, effort and terminal ledger', (tier, model, effort) => {
  const f = fixture('run-' + tier, tier);
  planned(f.budget());
  expect(dispatches(f.plan())).toEqual(tier === 'D' ? [red(tier), codex(tier)] : [codex(tier)]);
  const mf = f.build();
  f.stage(mf);
  const m = readManifest(mf);
  const result = f.review(mf);
  expect(result.status, result.stderr + result.stdout).toBe(0);
  const argv = fs.readFileSync(path.join(f.capture, 'argv-0'), 'utf8').split('\n');
  expect(argv.slice(0, 2)).toEqual(['exec', '-']);
  expect(argv[argv.indexOf('-s') + 1]).toBe('read-only');
  expect(argv).toContain(`model=${model}`);
  expect(argv).toContain(`model_reasoning_effort=${effort}`);
  const bytes = fs.readFileSync(path.join(f.capture, 'stdin-0'), 'utf8');
  expect(bytes).toBe(fs.readFileSync(m.readers.find(r => r.governor_gate === 'codex-structured')!.file!, 'utf8'));
  expect(bytes).toContain('P0 and P1 stop the merge');
  expect(bytes).toContain('policy-protected/**');
  expect(fs.readdirSync(f.capture).filter(n => n.startsWith('argv-'))).toHaveLength(1);
  expect(f.ledger().filter(r => r.gate === 'codex-structured').map(r => [r.record_type, r.verdict ?? r.reason]))
    .toEqual([['dispatch', 'on-plan'], ['verdict', 'clean']]);
  if (tier === 'A') {
    const receipt = path.join(f.dir, 'outside.json');
    const merged = m.merged;
    f.ok('gstack-review-dispatch', ['judge', '--ledger', m.ledger, '--merged', merged, '--judged', path.join(m.out, 'judged.jsonl')]);
    f.ok('gstack-review-dispatch', ['verify', '--ledger', m.ledger, '--outside-voice-out', receipt]);
    expect(JSON.parse(fs.readFileSync(receipt, 'utf8'))).toMatchObject({ status: 'completed', model, reviewer: 'codex-structured' });
  }
}, 45_000);

test('B4: a P1 verdict preserves its raw finding and collects once as a blocker', () => {
  const f = fixture('p1-verdict', 'A', { p1: true });
  planned(f.budget());
  const mf = f.build();
  f.stage(mf);
  const result = f.review(mf);
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(result.stdout).toContain('findings=1');
  const { merged } = readManifest(mf);
  expect(JSON.parse(fs.readFileSync(merged, 'utf8'))).toMatchObject({
    label: 'CRITICAL', raw: expect.stringContaining('[P1] docs/note.md:1'),
  });
  expect(f.ledger().find(r => r.record_type === 'verdict')).toMatchObject({ gate: 'codex-structured', verdict: 'issues_found', critical: 1 });
  expect(fs.readdirSync(f.capture).filter(n => n.startsWith('argv-'))).toHaveLength(1);
}, 45_000);

test('B4: unavailable named Codex model logs fallback before the one read', () => {
  const f = fixture('fallback', 'C', { missingAstra: true });
  planned(f.budget());
  const mf = f.build();
  f.stage(mf);
  const result = f.review(mf);
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(readLedger(readManifest(mf).ledger)).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'governor-model', requested: 'gpt-6.3-astra', source: 'fallback', model: 'gpt-6.2-sol' }),
  ]));
  expect(fs.readFileSync(path.join(f.capture, 'argv-0'), 'utf8')).toContain('model=gpt-6.2-sol');
}, 45_000);

test('B4: missing final verdict retries once, leaves the pass incomplete and never records clean', () => {
  const f = fixture('missing-verdict', 'A', { badVerdict: true });
  planned(f.budget());
  const mf = f.build();
  f.stage(mf);
  const result = f.review(mf);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('INCOMPLETE=codex-structured');
  expect(fs.readdirSync(f.capture).filter(n => n.startsWith('argv-'))).toHaveLength(2);
  expect(f.ledger().filter(r => r.gate === 'codex-structured').map(r => [r.record_type, r.verdict ?? r.reason]))
    .toEqual([['dispatch', 'on-plan'], ['verdict', 'error'], ['dispatch', 'retry'], ['verdict', 'error']]);
  expect(f.run('gstack-review-budget', ['complete', 'fixture']).stdout).toContain('INCOMPLETE=codex-structured');
}, 45_000);

/** Launch the read as a ship does, and kill it once Codex has the brief. */
async function cutOffRead(f: ReturnType<typeof fixture>, manifest: string, read: number) {
  const child = Bun.spawn([path.join(checkout, 'bin/gstack-review-dispatch'), 'governed-voice', '--manifest', manifest], { cwd: f.repo, env: f.env, stdout: 'ignore', stderr: 'ignore' });
  const given = path.join(f.capture, `stdin-${read}`);
  for (let i = 0; i < 300 && !fs.existsSync(given); i++) await Bun.sleep(50);
  expect(fs.existsSync(given)).toBe(true);
  child.kill('SIGKILL');
  await child.exited;
}
const attempts = (f: ReturnType<typeof fixture>) => f.ledger().filter(r => r.gate === 'codex-structured').map(r => [r.record_type, r.verdict ?? r.reason]);

test('B4: a read cut off midway finishes on a rerun, which counts the lost attempt', async () => {
  const f = fixture('cut-off', 'A', { hang: 1 });
  planned(f.budget());
  const mf = f.build();
  f.stage(mf);
  await cutOffRead(f, mf, 0);
  expect(attempts(f)).toEqual([['dispatch', 'on-plan']]);
  const again = f.review(mf);
  expect(again.status, again.stderr + again.stdout).toBe(0);
  expect(attempts(f)).toEqual([['dispatch', 'on-plan'], ['verdict', 'error'], ['dispatch', 'retry'], ['verdict', 'clean']]);
}, 60_000);

test('B4: two cut-off reads leave the pass incomplete, never a third read', async () => {
  const f = fixture('cut-off-twice', 'A', { hang: 2 });
  planned(f.budget());
  const mf = f.build();
  f.stage(mf);
  await cutOffRead(f, mf, 0);
  await cutOffRead(f, mf, 1);
  const third = f.review(mf);
  expect(third.status).toBe(2);
  expect(third.stderr).toContain('INCOMPLETE=codex-structured (the last attempt was cut off');
  expect(attempts(f)).toEqual([['dispatch', 'on-plan'], ['verdict', 'error'], ['dispatch', 'retry'], ['verdict', 'error']]);
  expect(fs.readdirSync(f.capture).filter(n => n.startsWith('argv-'))).toHaveLength(2);
}, 60_000);

test.each(['xhigh', 'max', 'ultra'])('B4: governed budget refuses %s from the model policy', (codexEffort) => {
  const f = fixture('refuse-' + codexEffort, 'C', { codexEffort });
  const result = f.budget();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('effort must be low, medium or high');
});

test('the governed ship guide takes its diff manifest against origin/<base>', () => {
  expect(fs.readFileSync(path.join(checkout, 'ship/sections/governor.md'), 'utf8')).toContain('gstack-diff-manifest origin/<base> [<RUN_ID>]');
});
