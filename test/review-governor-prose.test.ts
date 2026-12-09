/** Born-clean prose contract for the deterministic review governor. */
import { describe, test, expect } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(import.meta.dir, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SITES = [
  'ship/SKILL.md',
  ...fs.readdirSync(path.join(ROOT, 'ship/sections')).filter(f => f.endsWith('.md')).map(f => `ship/sections/${f}`),
  'review/SKILL.md',
  ...fs.readdirSync(path.join(ROOT, 'review/sections')).filter(f => f.endsWith('.md')).map(f => `review/sections/${f}`),
  'document-release/SKILL.md',
  ...fs.readdirSync(path.join(ROOT, 'document-release/sections')).filter(f => f.endsWith('.md')).map(f => `document-release/sections/${f}`),
];
const union = () => SITES.map(read).join('\n');

describe('review governor rendered prose', () => {
  test('subagent models are explicit and never Fable or Opus', () => {
    const text = union();
    expect(text).not.toMatch(/model:\s*["']?(?:fable|opus)/i);
    // Every general-purpose dispatch names its model beside it; inheriting the
    // session's family would launch Fable/Opus reviewers on a Fable/Opus lead.
    for (const site of SITES) {
      const prose = read(site);
      if (/^(ship|review)\/sections\/(review-army|adversarial)\.md$/.test(site)) {
        const overlay = read(site.split('/')[0] + '/sections/governor.md');
        expect(overlay).toContain('Every general-purpose Agent call');
        expect(overlay).toContain('`model: "sonnet"`');
        continue;
      }
      for (const m of prose.matchAll(/subagent_type:\s*["']general-purpose["']/g))
        expect(prose.slice(m.index!, m.index! + 180), site).toMatch(/model:\s*["'](?:sonnet|haiku)["']/);
    }
    expect(read('review/sections/governor.md')).toContain('Every specialist');
    expect(read('document-release/SKILL.md')).toContain('Every Agent/subagent call');
    for (const model of text.matchAll(/model:\s*["']([^"']+)["']/g))
      expect(['sonnet', 'haiku']).toContain(model[1]);
  });

  test('upstream dispatch, merge, QA and native adversarial contracts survive D4', () => {
    const text = union();
    expect(text).toContain('DIFF_LINES < 50');
    expect(text).toContain('DIFF_LINES > 200');
    expect(text).toContain('Collect and merge findings');
    expect(text).toContain('#### 8. Hand off to Fix-First');
    expect(text).toContain('Claude edge-case audit always runs');
    expect(text).toContain('Finish the adversarial phase');
    expect(text).toContain('upstream-specialist:<name>');
    expect(text).toContain('register-upstream "$RUN_ID" native-adversarial');
  });

  test('upstream and routed dispatches remain accounted and snapshot-bound', () => {
    const text = union();
    for (const gate of ['codex-structured', 'coverage-audit', 'plan-completion', 'doc-release', 'native-adversarial'])
      expect(text).toContain(`gstack-review-budget dispatch "$RUN_ID" ${gate}`);
    expect(text).toContain('manifest_wtree');
    expect(text).toContain('The packet carries CI evidence, the exact head SHA');
    expect(text).toContain('REPAIR_CYCLES_MAX');
    expect(text).toContain('rerun-check');
  });

  test('codex-structured always uses one strict packet exec before telemetry', () => {
    for (const root of ['ship', 'review']) {
      const rendered = read(`${root}/sections/governor.md`) + (root === 'ship' ? '\n' + read('ship/sections/governor-structured-slot.md') : '');
      const start = rendered.indexOf('### Governor codex-structured slot');
      expect(start).toBeGreaterThan(-1);
      const telemetry = rendered.indexOf('Persist both logs.', start);
      expect(telemetry).toBeGreaterThan(start);
      const step = rendered.slice(start, telemetry);
      const calls = step.split('\n').filter(line => /run-with-timeout.*\bcodex (?:exec|review)\b/.test(line));
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('run-with-timeout --effort high 540 codex exec -');
      expect(calls[0]).toContain('--json -o "$TMPANSWER" <"$STRUCTURED_PROMPT_FILE"');
      expect(step).toContain('NO FINDINGS');
      expect(step).toContain('Whatever CI_GREEN says');
      expect(step).toContain('do NOT run the build, the test suite, typecheck or any install');
      expect(step).not.toContain('CI_GREEN=true for the exact head SHA');
      expect(step).not.toContain('codex review --base');
      expect(step).not.toMatch(/Branch on\s*`CI_GREEN`/);
    }
  });

  test('D3 advisory policy overrides retained upstream AUTO-FIX and ASK defaults', () => {
    const text = union();
    expect(text).toContain('Auto-fix all AUTO-FIX');
    expect(text).toContain('advice ASK-only');
    expect(text).toContain("policy's BLOCKING/ADVISORY metadata never overrides upstream AUTO-FIX/ASK");
    expect(text).toContain('ADVISORY findings are NEVER fixed');
    expect(text).toContain('AUTOFIX_INFORMATIONAL=false');
    expect(text).toContain('## Advisories (not fixed)');
  });

  test('native completion is mandatory alongside all routed reviewers', () => {
    for (const root of ['ship', 'review']) {
      const text = [read(`${root}/SKILL.md`), ...fs.readdirSync(path.join(ROOT, root, 'sections'))
        .filter(f => f.endsWith('.md')).map(f => read(`${root}/sections/${f}`))].join('\n');
      expect(text).toContain('gstack-review-budget complete "$RUN_ID" --cycle <n>');
      expect(text).toContain('--require-native');
      expect(text).toContain('INCOMPLETE=');
      expect(text).toContain('STOP with a blocker report');
    }
  });

  test('deterministic gates remain present', () => {
    const ship = read('ship/SKILL.md') + read('ship/sections/tests.md') + read('ship/sections/test-failure-triage.md') + read('ship/sections/verify-and-push.md') + read('ship/sections/pr-body.md');
    expect(ship).toMatch(/tests fail[\s\S]{0,120}STOP|STOP[\s\S]{0,120}tests fail/i);
    expect(ship).toContain('gitleaks');
    expect(ship).toContain('gstack-post pr-create'); // D4: upstream moved scan-at-sink into the consent-aware posting binary.
    expect(ship).toContain('## Step 16: Verification Gate');
    expect(union()).toMatch(/\[P1\][\s\S]{0,160}GATE: FAIL[\s\S]{0,180}AskUserQuestion/);
  });

  test('missing-outcome warning is verbatim', () => {
    expect(union()).toContain('Outcome metadata missing — treating this slice as FINAL (full release review at tier {TIER}). Set it with: ~/.claude/skills/gstack/bin/gstack-outcome set --id <id> --slice <n> [--final] [--flag-flip]');
  });
});


test('ship fixes the whole bug class and records accepted or skipped resolution reasons', () => {
  const text = read('ship/sections/governor.md');
  expect(text).toContain('Apply each fix at every listed instance (`also at` / `instances`) and at any other instance of the same pattern in the diff. Output one line per fix:');
  expect(text).toContain('`resolve`; an accepted or skipped `resolve` takes `--reason "<wrong|intentional|minor|deferred>: <why>"`.');
  expect(text).toContain('A Fix answer covers every instance, as in item 2. Governor classification is telemetry; upstream AUTO-FIX/ASK governs');
});
