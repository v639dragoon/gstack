/**
 * A governed ship, driven through the real commands in the order ship/sections/{governor,review-army,adversarial,release-prep,pr-body}.md
 * give them, up to a written and verified receipt. The Codex CLI is a stub that answers from a queue; nothing else is faked.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CHECK_IDS } from '../lib/pregate';
import { cleanup, makeFixtureRepo, runBin, type FixtureRepo } from './helpers/restamp-fixture';

const repos: FixtureRepo[] = [];
afterEach(() => { while (repos.length) cleanup(repos.pop()!); });
const json = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const lines = (file: string) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(s => JSON.parse(s)) : [];
const RUN = 'ship-run', BRANCH = 'governed', LANE = 'tests=printf " 3 pass\\n 0 fail\\nRan 3 tests across 1 file. [5.00ms]\\n"';
type Tier = 'A' | 'C' | 'D';
type Said = { p: 1 | 2 | 3; at: string; text: string };
const FILE: Record<Tier, string> = { A: 'docs/note.md', C: 'mid-risk/utility.ts', D: 'policy-protected/access.ts' };
const POLICY = {
  version: 1, load_bearing_docs: ['docs/runbook.md'], auth_surfaces: ['policy-protected/**'], d_surfaces: ['policy-protected/**'], c_surfaces: ['mid-risk/**'], test_globs: ['test/**'],
  routing: {
    passes: { upstream_specialists: false, upstream_structured: false, codex_challenge: false, native_adversarial: false, red_team_loc_trigger: false, doc_voice: false, autofix_informational: false, audit_reuse: true, doc_release_by_impact: true, non_code_delta: true },
    budgets: { A: 1, B: 1, C: 2, D: 3 }, repair_cycles: { AB: 1, CD: 2 },
    models: { 'codex-structured': { C: { model: 'gpt-6.3-astra', effort: 'medium' }, D: { model: 'gpt-6.3-astra', effort: 'high' } } },
  },
};

function ship(tier: Tier) {
  const repo = makeFixtureRepo({ policy: { min_gstack_version: '1.93.33.0' } });
  repos.push(repo);
  Object.assign(repo, { reviewed: false });
  const { git, work, root, home } = repo, shim = path.join(root, 'shim'), replies = path.join(root, 'replies'), run = path.join(root, RUN), codexHome = path.join(root, 'codex');
  for (const d of [home, shim, replies, run, codexHome]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.redact-prepush-prompted'), '');
  fs.writeFileSync(path.join(codexHome, 'auth.json'), '{}');
  fs.writeFileSync(path.join(codexHome, 'config.toml'), 'model = "gpt-6.2-sol"\n');
  Object.assign(repo.env, {
    GSTACK_SESSION_KIND: 'spawned', GSTACK_CAPY: '', GSTACK_OFFLINE: '', GSTACK_NO_VOICE: '', CODEX_MODE: '', GSTACK_CODEX_MODEL: '', GSTACK_CODEX_EFFORT: '',
    CODEX_HOME: codexHome, REPLIES: replies, PATH: `${shim}:${process.env.PATH}`,
  });
  fs.writeFileSync(path.join(shim, 'codex'), `#!/bin/sh
case "$1" in
  --version) echo 'codex-cli 0.180.0'; exit 0 ;;
  debug) echo '{"models":[{"slug":"gpt-6.3-astra"},{"slug":"gpt-6.2-sol"}]}'; exit 0 ;;
  exec)
    [ "$2" = "-" ] || { echo OK; exit 0; }
    n=$(ls "$REPLIES" | grep -c '^stdin-')
    cat > "$REPLIES/stdin-$n"
    out=; prev=
    for arg do [ "$prev" != -o ] || out=$arg; prev=$arg; done
    { printf 'REVIEWED_TREE: %s %s\\n' "$(git rev-parse 'HEAD^{tree}')" "$(git rev-parse --show-toplevel)"; cat "$REPLIES/reply-$n"; } > "$out" || exit 1
    echo '{"type":"turn.completed"}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

  const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true }); fs.writeFileSync(path.join(work, file), text); };
  put('.gstack-policy.json', JSON.stringify(POLICY));
  put('changelog.d/README.md', 'One fragment per pull request. This file switches post-merge mode on.\n');
  git('add', '.'); git('commit', '-qm', 'policy'); git('push', '-q', 'origin', 'main'); git('checkout', '-qb', BRANCH);
  put(FILE[tier], tier === 'A' ? 'Run the report on Monday.\n' : 'export const size = -1;\nexport const name = 1;\n');
  git('add', '.'); git('commit', '-qm', 'change'); git('push', '-qu', 'origin', BRANCH);

  const call = (tool: string, ...args: string[]) => runBin(repo, `gstack-${tool}`, args);
  const ok = (tool: string, ...args: string[]) => { const r = call(tool, ...args); expect(r.status, `${tool} ${args.join(' ')}\n${r.err}${r.out}`).toBe(0); return r.out; };
  const since = new Date(Date.now() - 1000).toISOString();
  const s = { cycle: 0, pass: 0, passHead: '', voiceLedger: '', flags: [] as string[], docRelease: false, docs: '' };
  const inCycle = () => ['--run-id', RUN, '--cycle', String(s.cycle)];
  /** Step 9's repeat decision: what the plan wants after this pass. */
  const next = () => /^NEXT: (\S+)/m.exec(ok('review-plan', '--base', 'main', '--gate-tagged', '0', ...inCycle(), ...s.flags))?.[1];

  /** Step 5 and 9: the manifest and budget plan of this candidate, and the audits it owes. */
  const plan = () => {
    const manifest = ok('diff-manifest', 'main', RUN).match(/^MANIFEST_PATH=(.*)$/m)![1]!.replace(/^['"]|['"]$/g, '');
    const printed = ok('review-budget', 'plan', manifest, '--cycle', String(s.cycle), '--host', 'claude');
    for (const gate of ['coverage-audit', 'plan-completion']) {
      const d = call('review-budget', 'dispatch', RUN, gate, '--cycle', String(s.cycle));
      if (/reason=reused/.test(d.out)) continue;
      expect(d.out).toContain('DISPATCH=allowed');
      ok('review-budget', 'verdict', RUN, gate, 'clean', '--cycle', String(s.cycle));
    }
    const flags = Object.fromEntries(printed.split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    s.docRelease = flags.DOC_RELEASE === 'true';
    return flags;
  };
  const reply = (said: Said[]) => {
    const blocking = said.filter(x => x.p === 1);
    return `REVIEW_VERDICT: blocking=${blocking.length}${blocking.length ? ` at=${blocking.map(x => x.at).join(',')}` : ''}\n${said.map(x => `[P${x.p}] ${x.at} — ${x.text} — repair it — evidence: \`size\``).join('\n') || 'NO FINDINGS'}\nRecommendation: ${said.length ? 'repair because the finding is real' : 'ship because the candidate has no verified defects'}.\nVERDICT: ${said.length ? 'FINDINGS' : 'CLEAN'}\n`;
  };

  /** One governed pass, Steps 9 to 9.4: every planned reader answers, the scope tool sorts the findings, and `edit` is the author's fix. */
  const pass = (o: { codex?: Said[]; edit?: Record<string, string>; harm?: boolean } = {}) => {
    const budget = plan();
    s.pass++;
    const n = s.pass, dir = path.join(run, `p${n}`), mf = path.join(dir, 'pass-manifest.json'), head = git('rev-parse', 'HEAD');
    const planFlags = ['--gate-tagged', '0', ...inCycle(), ...(o.harm ? ['--lasting-harm'] : []), ...s.flags];
    ok('review-dispatch', 'pass', '--base', 'main', '--out', dir, '--pass', `p${n}`, '--', ...planFlags);
    const start = ok('review-log', '--start', 'review').split('\n')[0]!;
    ok('review-dispatch', 'mark', '--manifest', mf, '--log-start', 'pass:review', '--token', start);
    const m = json(mf), readers = m.readers.map((r: { role: string }) => r.role).sort();
    if (readers.includes('red-team')) {
      ok('review-dispatch', 'stage', '--manifest', mf, '--stage', 'red-team');
      const file = json(mf).readers.find((r: { role: string }) => r.role === 'red-team').file, output = path.join(dir, 'red-team.md');
      const mark = (state: string, ...a: string[]) => ok('review-dispatch', 'mark', '--manifest', mf, '--reader', 'red-team', '--state', state, ...a);
      mark('intent'); mark('created', '--path', '1');
      ok('review-dispatch', 'sent', '--ledger', m.ledger, '--role', 'red-team', '--sent', file);
      fs.writeFileSync(output, `REVIEWED_TREE: ${git('rev-parse', 'HEAD^{tree}')} ${fs.realpathSync(work)}\nNO FINDINGS\n`);
      ok('review-dispatch', 'collect', '--ledger', m.ledger, '--role', 'red-team', '--output', output, '--merged', m.merged, '--manifest', mf);
      mark('collected');
    }
    const voiceStart = ok('review-log', '--start', 'adversarial-review').split('\n')[0]!;
    ok('review-dispatch', 'mark', '--manifest', mf, '--log-start', 'voices:adversarial-review', '--token', voiceStart);
    ok('review-dispatch', 'stage', '--manifest', mf, '--stage', 'voices');
    const said = o.codex ?? [], reads = fs.readdirSync(replies).filter(x => x.startsWith('stdin-')).length;
    fs.writeFileSync(path.join(replies, `reply-${reads}`), reply(said));
    const voice = ok('review-dispatch', 'governed-voice', '--manifest', mf, '--native-model', 'claude-sonnet-5-5');
    expect(voice).toContain('"outside_status":"completed"');
    // The merged ledger names each finding; judge keeps the reader's own severity.
    const merged = lines(m.merged), judged = path.join(dir, 'judged.jsonl');
    fs.writeFileSync(judged, merged.map(f => JSON.stringify({ id: f.id, severity: f.label === 'CRITICAL' ? 'CRITICAL' : 'INFORMATIONAL', reason: 'read the code behind it' }) + '\n').join(''));
    ok('review-dispatch', 'judge', '--ledger', m.ledger, '--merged', m.merged, '--judged', judged);
    ok('review-dispatch', 'verify', '--ledger', m.ledger, '--outside-voice-out', path.join(run, 'outside-voice.json'));
    s.voiceLedger = m.ledger;
    const found = merged.filter(f => String(f.id).startsWith('codex-structured') || String(f.id).startsWith('outside-voice')).map((f, i) => ({ id: f.id as string, said: said[i]! }));
    const queue = path.join(dir, 'findings.json'), at = (x: Said) => ({ path: x.at.split(':')[0], line: Number(x.at.split(':')[1]), category: 'logic' });
    fs.writeFileSync(queue, JSON.stringify(found.map(f => ({ ...at(f.said), severity: f.said.p === 1 ? 'CRITICAL' : `P${f.said.p}`, summary: f.said.text, raised_by: 'outside-voice', ledger_id: `p${n}/${f.id}` }))));
    const scopes = found.length ? (JSON.parse(ok('review-scope', 'classify', '--base', 'main', '--pass', String(n), ...(n > 1 ? ['--range-base', s.passHead] : []), ...(budget.P2_FIX === 'true' ? ['--fix-p2'] : []), '--findings', queue, '--json')).findings as { scope: string }[]).map(x => x.scope) : [];
    const rows = found.map((f, i) => {
      const action = scopes[i] === 'fix' ? (o.edit ? 'fixed' : 'open') : 'noted';
      const severity = f.said.p === 1 ? 'CRITICAL' : 'INFORMATIONAL';
      ok('review-budget', 'finding', RUN, JSON.stringify({ severity: `P${f.said.p}`, fingerprint: `${f.said.at}:logic`, gate: 'codex-structured', summary: f.said.text }), '--cycle', String(s.cycle));
      return { fingerprint: `${f.said.at}:logic`, severity, locus: 'diff', kind: 'defect', blocking: f.said.p === 1, raised_by: 'outside-voice', ledger_id: `p${n}/${f.id}`, action };
    });
    const common = { via: 'ship', timestamp: new Date().toISOString(), run_id: RUN, cycle: s.cycle, commit: git('rev-parse', '--short', 'HEAD') };
    const open = rows.filter(r => r.blocking).length;
    ok('review-log', JSON.stringify({ ...common, skill: 'adversarial-review', status: rows.length ? 'issues_found' : 'clean', source: 'codex', host: 'claude', outside_provider: 'codex', outside_status: 'completed', phase: 'adversarial', tier: 'always', gate: 'informational', completed: true, converged: !open,
      model: budget.CODEX_MODEL || 'gpt-6.2-sol', effort: budget.CODEX_EFFORT, findings: rows.map(r => ({ ...r, action: r.blocking ? 'open' : 'noted' })) }), '--finish', voiceStart);
    const fixed = rows.filter(r => r.action === 'fixed');
    if (o.edit) {
      for (const [file, text] of Object.entries(o.edit)) put(file, text);
      git('add', '.');
      git('commit', '-qm', 'fix: pre-landing review fixes', ...fixed.flatMap(r => ['--trailer', `Review-Finding: ${r.ledger_id} reader=${r.raised_by}`]));
      for (const r of fixed) ok('review-budget', 'resolve', RUN, r.fingerprint, '--action', 'fixed');
    }
    const left = rows.filter(r => r.action === 'open').length;
    ok('review-log', JSON.stringify({ ...common, commit: git('rev-parse', '--short', 'HEAD'), skill: 'review', status: left ? 'issues_found' : 'clean', issues_found: left, critical: left, informational: 0, quality_score: 10, specialists: readers.includes('red-team') ? { 'red-team': { dispatched: true, findings: 0, critical: 0, informational: 0 } } : {},
      findings: rows, completed: true, converged: !o.edit && !left, cycles: o.edit ? 1 : 0, pass: n, review_scope: 'frozen', range_base: n > 1 ? s.passHead : null }), '--finish', start);
    if (o.edit) {
      const rerun = call('review-budget', 'rerun-check', RUN, '--cycle', String(s.cycle));
      expect([0, 3], rerun.err + rerun.out).toContain(rerun.status);
      s.cycle++;
      s.flags = ['--pass', String(n), '--last', 'full', ...(fixed.some(r => r.blocking) ? ['--fixed-blocking', '--critical-found'] : ['--fixed-below']), '--range-base', head, '--adversarial-ran'];
    }
    else s.flags = ['--pass', String(n), '--last', 'full', ...(left ? ['--blocking-open'] : []), '--range-base', head, '--adversarial-ran'];
    s.passHead = head;
    return { readers, scopes, budget };
  };

  const entry = (text: string) => put(`changelog.d/${BRANCH}.md`, `---\nbump: micro\n---\n${text}\n`);
  const commitEntry = (text: string) => { entry(text); git('add', '.'); git('commit', '-qm', 'changelog'); };

  /** Steps 12 to 16: a release note or doc edit committed after the review, which then carries to the new tree; nothing to carry when the note was in the review. */
  const release = (carry: 'before finish' | 'after finish' | 'nothing to carry', text = 'The size check is right.') => {
    const reviewed = ok('wtree').trim(), base = git('merge-base', 'origin/main', 'HEAD'), post = path.join(run, 'a1-post.json'), cycle = ['--cycle', String(s.cycle)];
    expect(ok('ship-release', 'version', '--base', 'main', '--bump', 'micro')).toContain('VERSION: skipped (post-merge');
    if (carry !== 'nothing to carry') entry(text);
    if (s.docRelease) {
      ok('review-budget', 'dispatch', RUN, 'doc-release', ...cycle);
      put('docs/guide.md', 'Sizes start at 1.\n');
      git('add', 'docs/guide.md'); git('commit', '-qm', 'docs: sizes start at 1');
    }
    ok('docs-candidate', 'snapshot', '--out', post, '--audit-id', 'a1', '--mode', s.docRelease ? 'edit' : 'read-only', '--base', base, '--docs', 'docs');
    if (s.docRelease) {
      ok('review-budget', 'verdict', RUN, 'doc-release', 'issues_found', ...cycle);
      s.docs = path.join(run, 'docs-audit.json');
      fs.writeFileSync(s.docs, JSON.stringify({ status: 'updated', scope: 'docs' }));
    }
    if (carry !== 'nothing to carry') {
      const rerun = ok('review-budget', 'rerun-check', RUN, ...cycle);
      expect(rerun).toMatch(/^FULL_RERUN=false$/m);
      expect(rerun).toMatch(/^DOC_ONLY=true$/m);
    }
    const carryReview = () => {
      ok('review-budget', 'carry-forward', RUN, ...cycle);
      ok('review-log', '--carry-forward', RUN);
      ok('review-budget', 'complete', RUN, ...cycle, '--require-audits');
    };
    if (carry === 'before finish') carryReview();
    const finish = ok('ship-release', 'finish', '--base', 'main', '--reviewed-tree', reviewed, '--reviewed-base', base, '--docs-post', post, '--lane', LANE, ...(s.docRelease ? ['--docs-rechecked'] : []));
    if (carry === 'after finish') carryReview();
    ok('review-budget', 'complete', RUN, ...cycle, '--require-audits', '--final');
    return finish;
  };

  /** Steps 11.5 to 19: completion, the loop summary, the receipt, and a reader's check of it. */
  const receipt = (voiceLedger = true) => {
    const complete = call('review-budget', 'complete', RUN, '--cycle', String(s.cycle), '--require-audits');
    if (complete.status !== 0) return { step: 'complete', err: complete.err + complete.out };
    const head = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}'), f = (name: string) => path.join(run, name);
    fs.writeFileSync(f('body.md'), 'Check size.\n\n<!-- gstack:agent-notes -->\n');
    fs.writeFileSync(f('pregate.json'), JSON.stringify({ schema_version: 1, head, tree, base: 'main', generated_at: new Date().toISOString(), verdict: 'pass', checks: CHECK_IDS.map(id => ({ id, status: 'pass' })), requires_remote: [] }));
    fs.writeFileSync(f('gate.json'), JSON.stringify({ tests: { pass: 1, fail: 0, skip: 0 } }));
    ok('issue-links', '--base', 'main', '--out', f('issues.json'));
    const summary = call('review-scope', 'summary', '--since', since, '--run', run, '--base', 'main', '--out', f('loop.json'));
    if (summary.status !== 0) return { step: 'summary', err: summary.err + summary.out };
    const write = call('ship-receipt', 'write', '--pr', '42', '--run', RUN, '--base', 'main', '--gate', `@${f('gate.json')}`, '--pregate', f('pregate.json'), '--issues', `@${f('issues.json')}`, '--review-loop', `@${f('loop.json')}`,
      '--outside-voice', `@${f('outside-voice.json')}`, ...(voiceLedger ? ['--governed-voice-ledger', s.voiceLedger] : []), ...(s.docs ? ['--docs', `@${s.docs}`] : []), '--body', f('body.md'));
    if (write.status !== 0) return { step: 'write', err: write.err + write.out };
    const verify = call('ship-receipt', 'verify', '--body', f('body.md'), '--root', work, '--json');
    if (verify.status !== 0) return { step: 'verify', err: verify.err + verify.out };
    const converged = call('review-budget', 'converged', RUN);
    return { step: converged.status === 0 ? 'landable' : `converged: ${converged.out.trim().split('\n').at(-1)}`, err: '', loop: json(f('loop.json')) };
  };
  return { git, ok, next, pass, commitEntry, release, receipt };
}

const GOOD = { 'mid-risk/utility.ts': 'export const size = 1;\nexport const name = 1;\n' };
const P1: Said = { p: 1, at: 'mid-risk/utility.ts:1', text: 'A negative size empties the list' };
const P2: Said = { p: 2, at: 'mid-risk/utility.ts:2', text: 'The name is a number' };

describe.skipIf(process.platform === 'win32')('a governed ship reaches a receipt that may land', () => {
  for (const carry of ['before finish', 'after finish'] as const) test(`tier C: a P1 and a P2 are fixed, Codex alone reads the fix clean, and the review carries ${carry}`, () => {
    const f = ship('C');
    const first = f.pass({ codex: [P1, P2], edit: GOOD });
    expect([first.readers, first.scopes]).toEqual([['outside-voice'], ['fix', 'fix']]);
    expect(f.pass().readers).toEqual(['outside-voice']);
    expect(f.next()).toBe('done');
    f.release(carry);
    const r = f.receipt();
    expect(r.step, r.err).toBe('landable');
    expect(r.loop).toMatchObject({ passes: 2, rounds: 2, blocking_found: 1, fixed: 2 });
  }, 240_000);

  test('tier A docs: one clean Codex read, no documentation audit', () => {
    const f = ship('A');
    expect(f.pass().readers).toEqual(['outside-voice']);
    expect(f.next()).toBe('done');
    f.release('after finish');
    const r = f.receipt();
    expect(r.step, r.err).toBe('landable');
    expect(r.loop).toMatchObject({ passes: 1, rounds: 1, blocking_found: 0 });
  }, 240_000);

  test('a changelog entry that makes a claim goes in before the review; added later, it needs another read', () => {
    const text = 'The report now loads in 1.5 seconds.';
    const late = ship('A');
    expect(late.pass().budget.CHANGELOG_ENTRY).toBe('missing');
    late.release('after finish', text);
    const refused = late.receipt();
    expect([refused.step, refused.err]).toEqual(['summary', expect.stringContaining('REVIEW_TREE_MISMATCH')]);
    const early = ship('A');
    early.commitEntry(text);
    expect(early.pass().budget.CHANGELOG_ENTRY).toBe('committed');
    early.release('nothing to carry');
    const r = early.receipt();
    expect(r.step, r.err).toBe('landable');
  }, 240_000);

  test('tier D: the red team reads before and after the fix, beside Codex', () => {
    const f = ship('D');
    const both = ['outside-voice', 'red-team'], fix = { 'policy-protected/access.ts': 'export const size = 1;\nexport const name = 1;\n' };
    expect(f.pass({ codex: [{ ...P1, at: 'policy-protected/access.ts:1' }], edit: fix }).readers).toEqual(both);
    expect(f.pass().readers).toEqual(both);
    f.release('after finish');
    const r = f.receipt();
    expect(r.step, r.err).toBe('landable');
  }, 240_000);

  test('a P2 raised once the repair rounds are spent is a note, and the ship still lands', () => {
    const f = ship('A'), at = 'docs/note.md:1';
    expect(f.pass({ codex: [{ p: 2, at, text: 'Monday is a holiday' }], edit: { 'docs/note.md': 'Run the report on Tuesday.\n' } }).scopes).toEqual(['fix']);
    const last = f.pass({ codex: [{ p: 2, at, text: 'The hour is missing' }] });
    expect([last.budget.P2_FIX, last.scopes]).toEqual(['false', ['note']]);
    expect(f.ok('review-budget', 'report', 'ship-run')).toMatch(/^P2_NOTE: docs\/note\.md:1:logic The hour is missing$/m);
    f.release('after finish');
    const r = f.receipt();
    expect(r.step, r.err).toBe('landable');
  }, 240_000);

  test('it writes no receipt while a P1 is open, or without the Codex ledger', () => {
    const open = ship('C');
    expect(open.pass({ codex: [P1] }).scopes).toEqual(['fix']);
    const held = open.receipt();
    expect(held.step).not.toMatch(/landable|converged/);
    expect(held.err).toMatch(/RECEIPT_BLOCKER_OPEN|mid-risk\/utility\.ts:1/);
    const clean = ship('C');
    clean.pass();
    const bare = clean.receipt(false);
    expect([bare.step, bare.err]).toEqual(['write', expect.stringContaining('--governed-voice-ledger')]);
  }, 240_000);
});
