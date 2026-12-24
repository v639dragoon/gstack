import { expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildManifest, renderStage } from '../lib/review-pass';
import { sliceDiff, sectionTexts } from '../lib/review-brief';
import { REVIEW_DIFF_MAX_BYTES } from '../lib/review-exclude';

const root = path.resolve(import.meta.dir, '..');
const section = (file: string, chars: number) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n+${'x'.repeat(chars)}\n`;
const governor = { run_id: 'cap', cycle: 0, tier: 'A', routed_effort: 'medium', specialist_reasons: [], bug_class: [] };
const base = 'd316f743e2e3b031282135896efa78d9c84964f1';

test('upstream outside voice bounds its diff on whole files', () => {
  const first = section('src/selected.ts', 100);
  const second = section('data/large.json', 1_000);
  expect(sliceDiff(first + second, Buffer.byteLength(first + second))).toMatchObject({ sliced: false, text: first + second });
  expect(sliceDiff(first + second, Buffer.byteLength(first))).toMatchObject({ sliced: true, text: first, left: ['data/large.json'] });
});

for (const kind of ['diff', 'prompt'] as const) {
  test(`governed voice refuses an oversized ${kind} without writing a dispatchable brief`, () => {
    const out = fs.mkdtempSync('/tmp/brief-cap-');
    try {
      const m = buildManifest({ pass: 'p1', out, ledger: path.join(out, 'ledger.jsonl'), base: 'main', diffBase: base,
        root, checklistRoot: root, next: 'full', planLines: [],
        dispatches: [{ role: 'outside-voice', name: 'codex-structured', effort: 'full', exclude: [], governor_gate: 'codex-structured', governor }],
        governor: { metadata: governor, plan: {}, text: kind === 'prompt' ? 'x'.repeat(1_048_577) : 'context', ci: 'unknown' } });
      const diff = section('src/selected.ts', kind === 'diff' ? REVIEW_DIFF_MAX_BYTES + 1 : 500);
      expect(() => renderStage(m, 'voices', sectionTexts(root), () => diff))
        .toThrow(kind === 'diff' ? /exceeds the diff ceiling/ : /maximum 1048576/);
      expect(fs.existsSync(m.ledger)).toBe(false);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });
}
