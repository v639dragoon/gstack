import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
const read = (name: string) => readFileSync(new URL(`../ship/sections/${name}.md`, import.meta.url), 'utf8');

test('ship applies Greptile policy before both stages', () => {
  for (const [section, dispatch] of [['greptile-early', 'gstack-greptile-early detect'], ['greptile', 'Dispatch a subagent']]) {
    const text = read(section);
    const flag = text.indexOf('GREPTILE=false');
    expect(flag).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(dispatch)).toBeGreaterThan(flag);
  }
});

test('audit switches still gate coverage rating, reuse and doc voice', () => {
  expect(read('test-coverage')).toContain('COVERAGE_RATING=false');
  expect(read('test-coverage')).toContain('Star rating: off');
  expect(read('documentation')).toContain('CODEX_DOC_VOICE=false');
  expect(read('documentation')).toContain('DOC_RELEASE=false');
  expect(read('governor')).toContain('DISPATCH=blocked reason=reused');
  expect(read('governor')).toContain('`AUTOFIX_INFORMATIONAL=false`, then list at most `MAX_ADVISORIES` other below-floor findings and advisory test stubs, with no fixes or approval prompts for them.');
});

test('a P2 is fixed while P2_FIX=true and every leftover reaches the PR body', () => {
  const governor = read('governor');
  for (const words of ['`P2_FIX=true`', '`--fix-p2`', '`P2_FIX=false` it is a note', 'AUTO-FIX it after the blockers and never ASK', 'Record every confirmed P2 with `finding`', 'first every `P2_NOTE:` line'])
    expect(governor).toContain(words);
  const pr = read('pr-body'), section = pr.slice(pr.indexOf('## Advisories (not fixed)'), pr.indexOf('## Pre-Landing Review'));
  expect(section).toContain('First every `P2_NOTE:` line');
  expect(section).toContain('none left out');
  expect(section.indexOf('P2_NOTE')).toBeLessThan(section.indexOf('MAX_ADVISORIES (5) other'));
});

test('the changelog entry is committed before the lanes and the review, and the brief names its acceptance file', () => {
  const governor = read('governor');
  for (const words of ['At `CHANGELOG_ENTRY=missing`', 'before Step 5 choose the bump level (Step 12, item 2)', 'write the entry (Step 13)',
    'any TODOS entry already due (Step 14), commit them', 'keep that level, change only what is wrong and add only what was approved since', '`--acceptance <file>`, before `--`', 'Read its `ACCEPTANCE:` line before\nany reader starts'])
    expect(governor).toContain(words);
  for (const words of ['(its `README.md` is the mode marker, never a fragment)', 'If one exists, rewrite it in place on every rerun (once a review has read it, only what is wrong)'])
    expect(read('changelog')).toContain(words);
});

test('ship carries docs skip, exact test-lane backstop and completion through acceptance', () => {
  for (const section of ['documentation', 'verify-and-push', 'pr-body']) expect(read(section)).toContain('Documentation: skipped (tier A/B, no doc-impact)');
  for (const section of ['tests', 'verify-and-push', 'pr-body']) {
    expect(read(section)).toContain('FULL_LANES_REQUIRED=false');
    expect(read(section)).toContain('build: DEFERRED to CI check {CI_BACKSTOP}');
  }
  expect(read('pr-body')).toContain('--governed-voice-ledger');
  expect(read('governor')).toContain('--require-audits');
});
