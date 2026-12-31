/** Surviving outside voice templates must cap their automatic effort and record the resolved choice. */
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

describe('outside voice effort routing', () => {
  test('the outside design voice binds one plan-review model and carries the resolved effort', () => {
    const content = read('plan-design-review/sections/outside-voices.md');
    expect(content).toContain("export GSTACK_CODEX_VOICE='plan-review' GSTACK_CODEX_VOICE_DEFAULT=high");
    expect(content).toContain('role-ready exec) || exit $?');
    expect(content).toContain("s/^CODEX_ROUTE_EFFORT: //p");
    expect(codexLineWith(content, '_OUTSIDE_INPUT')).toContain('run-with-timeout --effort high');
    expect(codexLineWith(content, '_OUTSIDE_INPUT')).toContain('${_CODEX_SEL:?}');
    expect(content).toContain(`gstack-voice-row" 'plan-design-review' 'plan-review' "\${1}"`);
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
      'review/SKILL.md',
      'plan-design-review/sections/outside-voices.md',
      'office-hours/sections/second-opinion.md',
      'ship/SKILL.md',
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
