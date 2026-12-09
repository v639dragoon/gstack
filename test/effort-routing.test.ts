/**
 * Phase 0 effort routing — rendered-prose pins over every codex call site.
 *
 * The routing contract (audit §10 "stop using xhigh implicitly; route effort"):
 *  - D4 restores the upstream native and outside passes. The additional governor codex-structured is plan-routed
 *    at MEDIUM for A/B/C and HIGH for D.
 *  - D4 plan-stage voices use upstream's HIGH gate default and role binding;
 *    doc review keeps MEDIUM. Explicit policy routes ride the same carrier.
 *  - xhigh exists ONLY as the /codex --xhigh user override, and an applied
 *    override must be RECORDED (effort_source user-override + effort_reason;
 *    gstack-gate-log refuses the record without a reason).
 *  - Every codex-call reviews.jsonl row template carries an "effort" field.
 *
 * Assertions are LINE-scoped where two efforts legitimately coexist in one
 * file: the stderr tempfile name (TMPERR_ADV / TMPERR / TMPERR_PV /
 * TMPERR_DOC) uniquely identifies each call site, so demoting the WRONG site
 * fails even though both spellings appear somewhere in the file.
 */
import { describe, test, expect } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(import.meta.dir, '..');

const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf-8');

/** The send-binary invocation for exec or structured review. Upstream moved
 * supervision and effort into run-with-timeout; temporary names are shared. */
function codexLineWith(content: string, marker: string): string {
  const lines = content.split('\n').filter(l => l.includes('run-with-timeout --effort') && l.includes(marker));
  expect(lines.length).toBeGreaterThan(0);
  return lines[0];
}

/** The gstack-review-log row template for one skill value. v1.86+ also renders a
 * disabled-review record (`"status":"skipped"`, no model ran, so no effort) ahead
 * of the run row; the effort pin is on the row a completed run persists. */
function rowLine(content: string, skill: string): string {
  const lines = content
    .split('\n')
    .filter((l) => l.includes(`"skill":"${skill}"`) && l.includes('gstack-review-log'))
    .filter((l) => !l.includes('"status":"skipped"'));
  expect(lines.length).toBeGreaterThan(0);
  return lines[0];
}

describe('effort routing (Phase 0)', () => {
  const ADVERSARIAL_SITES = ['ship/sections/governor.md', 'review/sections/governor.md', '.factory/skills/gstack-ship/sections/governor.md'];
  for (const site of ADVERSARIAL_SITES) {
    test(`${site}: upstream passes coexist with the plan-routed slot`, () => {
      const content = read(site) + (site.includes('gstack-ship/') || site.startsWith('ship/') ? '\n' + read(site.replace('governor.md', 'governor-structured-slot.md')) : '');
      const isShip = site.includes('ship');
      const upstream = read(site.replace('governor.md', isShip ? 'adversarial.md' : 'edge-case-audit.md'));
      expect(upstream).toContain(isShip ? 'DISPATCH: adversarial-native' : 'edge-case audit (inline on small low-risk diffs; subagent otherwise)');
      expect(upstream).toContain(isShip ? 'adversarial challenge' : 'defensive audit pass');
      // /review follows upstream's edge-case audit labels (v1.109.2); gstack-review-budget maps them to native-adversarial.
      expect(content).toContain(isShip ? 'native-adversarial' : 'native-edge-case-audit');
      const line = codexLineWith(content, 'codex exec -');
      expect(line).toContain('run-with-timeout --effort');
      expect(content).toContain('GSTACK_CODEX_GATE_DEFAULT="{PLAN_EFFORT}"');
      expect(content).toContain('role-ready exec --model');
    });

    test(`${site}: the adversarial-review row records its effort`, () => {
      const content = read(site) + (site.includes('gstack-ship/') || site.startsWith('ship/') ? '\n' + read(site.replace('governor.md', 'governor-structured-slot.md')) : '');
      expect(content).toContain(site.includes('ship') ? '"skill":"adversarial-review"' : '"skill":"edge-case-audit"');
      const row = content.split('\n').find(l => l.includes('gstack-review-log') && l.includes('{EFFECTIVE_EFFORT}'))!;
      expect(row).toBeDefined();
      expect(row).toContain('"effort":"{EFFECTIVE_EFFORT}"');
      expect(row).toContain('"effort_source":"{EFFECTIVE_EFFORT_SOURCE}"');
    });
  }

  const PLAN_VOICE_SITES = [
    'plan-ceo-review/sections/review-sections.md',
    'plan-eng-review/sections/review-sections.md',
    'plan-devex-review/sections/review-sections.md',
  ];
  for (const site of PLAN_VOICE_SITES) {
    test(`${site}: the plan outside voice uses upstream role binding and records its effective effort`, () => {
      const content = read(site) + (site.includes('gstack-ship/') || site.startsWith('ship/') ? '\n' + read(site.replace('governor.md', 'governor-structured-slot.md')) : '');
      // D4 v1.91.92: upstream's high default and one role selection replace
      // the fork's second resolve/select. Explicit policy routing rides that
      // same selection and supplies only the gate default; env/config win.
      expect(content).toContain("export GSTACK_CODEX_VOICE='plan-review' GSTACK_CODEX_VOICE_DEFAULT=high");
      expect(content).toContain('role-ready exec) || exit $?');
      expect(content).toContain("s/^CODEX_ROUTE_EFFORT: //p");
      expect(codexLineWith(content, '_OUTSIDE_INPUT')).toContain('run-with-timeout --effort high');
      expect(codexLineWith(content, '_OUTSIDE_INPUT')).toContain('${_CODEX_SEL:?}');
      expect(content).toContain(`gstack-voice-row" '${site.split('/')[0]}' 'plan-review' "\${1}"`);
      const row = rowLine(content, 'codex-plan-review');
      expect(row).toContain('"effort":"{EFFECTIVE_EFFORT}"');
      expect(row).toContain('"effort_source":"{EFFECTIVE_EFFORT_SOURCE}"');
    });
  }

  test('document-release: the codex doc voice is routed to medium and records it', () => {
    const content = read('document-release/sections/release-body.md');
    // D4: no-role dispatch still binds one upstream selection; the explicit
    // voice route is resolved within the helper before that selection.
    expect(content).toContain("export GSTACK_CODEX_VOICE='doc-release' GSTACK_CODEX_VOICE_DEFAULT=medium");
    expect(codexLineWith(content, '_OUTSIDE_INPUT')).toContain('run-with-timeout --effort medium');
    expect(content).toContain(`gstack-voice-row" 'document-release' 'doc-release' "\${1}"`);
    const row = rowLine(content, 'codex-doc-review');
    expect(row).toContain('"effort":"{EFFECTIVE_EFFORT}"');
    expect(row).toContain('"effort_source":"{EFFECTIVE_EFFORT_SOURCE}"');
  });

  test('xhigh lives ONLY in the /codex skill, as an explicit recorded override', () => {
    const codexSkill = read('codex/SKILL.md') + read('codex/sections/review-mode.md');
    expect(codexSkill).toContain('xhigh');
    expect(codexSkill).toContain('"effort_source":"user-override"');
    expect(codexSkill).toContain('effort_reason');
    expect(codexSkill).toContain('unrecorded xhigh run is a bug');

    // No other rendered review/plan surface may mention xhigh — an implicit
    // xhigh appearing anywhere else is exactly what Phase 0 prohibits.
    for (const site of [
      ...ADVERSARIAL_SITES,
      ...PLAN_VOICE_SITES,
      'document-release/sections/release-body.md',
      'ship/SKILL.md',
      'ship/sections/review-army.md',
    ]) {
      expect(read(site)).not.toContain('model_reasoning_effort="xhigh"');
      expect(read(site)).not.toContain('model_reasoning_effort="ultra"');
    }
  });

  test('ultra is never selected automatically anywhere: no rendered template spells it as an effort', () => {
    // dohma ruling 2026-09-03: effort above high is an explicit escalation
    // with a recorded reason (gstack-gate-log refuses it otherwise). The
    // /codex skill documents the rule; no template may pass ultra.
    const codexSkill = read('codex/SKILL.md');
    expect(codexSkill).toContain('ultra');
    expect(codexSkill).toContain('never selected automatically');
    const walk = (dir: string): string[] =>
      fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(rel);
        return /\.md$/.test(e.name) ? [rel] : [];
      });
    const skillDirs = fs.readdirSync(ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, e.name, 'SKILL.md')))
      .map((e) => e.name);
    for (const rel of skillDirs.flatMap(walk)) {
      expect(read(rel), rel).not.toContain('model_reasoning_effort="ultra"');
    }
  });

  test('/codex standalone review row records effort + source', () => {
    const codexSkill = read('codex/SKILL.md') + read('codex/sections/review-mode.md');
    const row = rowLine(codexSkill, 'codex-review');
    expect(row).toContain('"effort":"EFFORT"');
    expect(row).toContain('"effort_source":"EFFORT_SOURCE"');
  });

  test('every rendered codex exec/review line pins model_reasoning_effort', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (entry.name === 'SKILL.md' || (p.includes(`${path.sep}sections${path.sep}`) && entry.name.endsWith('.md'))) files.push(p);
      }
    };
    walk(ROOT);
    const calls = files.flatMap((file) => {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      let fenced = false;
      return lines.flatMap((line, i) => {
        if (line.trim().startsWith('```')) { fenced = !fenced; return []; }
        return fenced && (/^\s*codex (exec|review)\b/.test(line) || (line.includes('run-with-timeout') && /\bcodex (exec|review)\b/.test(line)))
          ? [{ file, line: lines.slice(i, i + 40).join('\n').split('\n```')[0] }]
          : [];
      });
    });
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.line, `${path.relative(ROOT, call.file)}: ${call.line}`).toMatch(/model_reasoning_effort|run-with-timeout\s+(?:--user-invoked\s+)?--effort/);
    }
  });
});
