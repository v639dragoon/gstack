/**
 * Phase 0 Red Team scheduling — rendered-prose pins.
 *
 * Pattern follows test/ship-review-loop.test.ts: assert the RENDERED surfaces
 * (never the resolver source), across every host that inlines the Review Army
 * section. The claude ship skill carries Review Army in
 * ship/sections/review-army.md (not inlined into ship/SKILL.md), /review
 * and factory also keep it in lazy section files; the codex host strips Review
 * Army entirely, so the codex golden is deliberately NOT a site here.
 *
 * What these pins protect, in both directions:
 *  - Ship launches the large-diff pass alongside its specialists. Upstream
 *    review keeps its narrower single-pass selector and later dispatch.
 *  - The late (specialist-CRITICAL) path still hands Red Team the merged
 *    findings — the input contract the early path deliberately lacks.
 *  - The dispatch keeps the any-specialist trigger and the shared upstream
 *    checklist keeps its certified text.
 */
import { describe, test, expect } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(import.meta.dir, '..');

const RENDERED_SITES = [
  'ship/sections/review-army.md',
  'review/sections/review-army.md',
  '.factory/skills/gstack-ship/sections/review-army.md',
];

const SHIP_ACTIVATION = 'Only if DIFF_LINES > 200 OR any specialist produced a CRITICAL finding.';
const REVIEW_ACTIVATION = 'Only if DIFF_LINES > 200 (and not in single-pass inline mode) OR any specialist produced a CRITICAL finding.';

describe('Red Team scheduling (Phase 0)', () => {
  for (const site of RENDERED_SITES) {
    const content = fs.readFileSync(path.join(ROOT, site), 'utf-8');

    const isShip = site.includes('ship/');

    test(`${site}: the activation condition survives verbatim`, () => {
      expect(content).toContain(isShip ? SHIP_ACTIVATION : REVIEW_ACTIVATION);
    });

    if (isShip) {
      test(`${site}: early path launches in the same parallel dispatch as the specialists`, () => {
        expect(content).toMatch(/SAME parallel dispatch\s+message/);
        expect(content).toContain('EARLY path (DIFF_LINES > 200)');
      });
    } else {
      test(`${site}: cross-cutting review follows the specialist batch`, () => {
        expect(content).toContain('dispatch it after the others return');
        expect(content).not.toContain('EARLY path (DIFF_LINES > 200)');
      });
    }

    test(`${site}: late path still receives the merged specialist findings`, () => {
      expect(content).toContain('The merged specialist findings from Step');
      expect(content).toContain('who found the following issues');
    });

    test(`${site}: per-gate telemetry and the manifest index are wired in`, () => {
      expect(content).toContain('gstack-gate-log');
      expect(content).toContain('gstack-diff-manifest');
      // The manifest is an index, never a diff replacement — the raw diff
      // command must still be in the specialist prompt.
      expect(content).toContain('git diff "$DIFF_BASE"');
      expect(content).toMatch(/never\s+replaces the (raw )?diff/);
    });

    test(`${site}: the narrower security-specialist trigger wording never returns`, () => {
      expect(content).not.toMatch(/security specialist found CRITICAL/);
    });
  }

  test('the cross-cutting checklist retains upstream scope and the dispatch owns activation', () => {
    const checklist = fs.readFileSync(path.join(ROOT, 'review/specialists/cross-cutting.md'), 'utf-8');
    expect(checklist).toContain('security specialist found CRITICAL findings');
    expect(checklist).toContain('Runs AFTER other specialists.');
  });
});
