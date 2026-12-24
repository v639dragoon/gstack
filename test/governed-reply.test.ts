/**
 * The governed Codex reply contract on shapes real reviews use. Each refused reply costs a second read and then stops the ship,
 * so a correct reply must be accepted whatever its paths or its quoted evidence look like.
 */
import { describe, expect, test } from 'bun:test';
import { governedReplyAccepted } from '../lib/review-dispatch-voice';
import { lineLocus, parseReply } from '../lib/review-ledger';
import { parseVerdict } from '../lib/review-verdict';

const STRICT = 'outside-voice/codex-structured';
const reply = (verdict: string, findings: string[], end = findings.length ? 'FINDINGS' : 'CLEAN') =>
  [`REVIEWED_TREE: ${'a'.repeat(40)} /work/app`, `REVIEW_VERDICT: ${verdict}`, ...(findings.length ? findings : ['NO FINDINGS']),
    'Recommendation: repair the cited defect because it loses a saved change.', `VERDICT: ${end}`].join('\n');
const at = (label: string, place: string, evidence = '`save(row)`') => `[${label}] ${place} — a retry drops the saved row — keep the row until the write returns — evidence: ${evidence}`;

describe('paths with route folders', () => {
  const places = ['app/p/[id]/view.ts:196', 'app/docs/[...slug]/page.tsx:4', 'app/docs/[[...slug]]/page.tsx:4', 'app/(site)/tokens.ts:44', 'app/@modal/(.)photo/page.tsx:7', 'lib/plain.ts:9'];
  test.each(places)('%s is a location, read whole', (place) => {
    expect(parseVerdict(`REVIEW_VERDICT: blocking=1 at=${place}`)).toEqual({ state: 'valid', blocking: 1, at: [place] });
    expect(lineLocus(at('P1', place))).toBe(place);
    expect(governedReplyAccepted(reply(`blocking=1 at=${place}`, [at('P1', place)]))).toBe(true);
  });
  test('the same file name in two route folders is two places', () => {
    expect(lineLocus('app/a/[id]/page.tsx:3')).not.toBe(lineLocus('app/b/[id]/page.tsx:3'));
  });
  test('brackets that are no folder stay out of the location', () => {
    expect(lineLocus('Drops rows (lib/q.ts:7).')).toBe('lib/q.ts:7');
    expect(lineLocus('[P1] lib/q.ts:7 drops rows')).toBe('lib/q.ts:7');
    for (const bad of ['somewhere', '[id]', 'https://x.test/a.ts:3', 'a.ts']) expect(parseVerdict(`REVIEW_VERDICT: blocking=1 at=${bad}`).state, bad).toBe('malformed');
  });
});

describe("the strict reader's own label", () => {
  const quoted = at('P2', 'docs/policy.md:21', '“CRITICAL, P0 and P1 are blocking.”');
  test('a severity quoted as evidence never raises or lowers it', () => {
    expect(parseReply(STRICT, reply('blocking=0', [quoted]), true, true).findings.map(f => f.label)).toEqual(['P2']);
    expect(governedReplyAccepted(reply('blocking=0', [quoted]))).toBe(true);
    const labels = parseReply(STRICT, reply('blocking=2', [at('P0', 'a.ts:1', '`P3`'), at('P1', 'b.ts:2', '`LOW`'), at('P3', 'c.ts:3', '`P1`')]), true, true).findings.map(f => f.label);
    expect(labels).toEqual(['P0', 'CRITICAL', 'P3']);
  });
  test('every other reader keeps the most severe label on the line', () => {
    expect(parseReply('red-team', reply('blocking=0', [quoted]), true, true).findings.map(f => f.label)).not.toEqual(['P2']);
  });
  test('a count or a closing line that does not match the findings is still refused', () => {
    expect(governedReplyAccepted(reply('blocking=0', [at('P1', 'a.ts:1')]))).toBe(false);
    expect(governedReplyAccepted(reply('blocking=1', [at('P2', 'a.ts:1')]))).toBe(false);
    expect(governedReplyAccepted(reply('blocking=0', [at('P2', 'a.ts:1')], 'CLEAN'))).toBe(false);
  });
});
