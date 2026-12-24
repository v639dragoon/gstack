/**
 * lib/routine-question.ts: which cards come back to the session once with the
 * user's rule for routine ship and review questions. It never answers one, so a
 * wrong yes costs a model turn; what must hold is the rule text itself.
 */
import { describe, expect, test } from 'bun:test';
import { looksRoutine, ROUTINE_REMINDER, type RoutineCard } from '../lib/routine-question';

const card = (label: string, over: Partial<RoutineCard> = {}): RoutineCard => ({
  id: 'ship-codex-structured-gate',
  header: 'Codex gate',
  question: 'The outside review found one bug. Fix it before the PR opens?',
  options: [{ label: `A) ${label} (recommended)` }, { label: 'B) Ship it named' }],
  ...over,
});

describe('looks routine', () => {
  test.each([
    'Fix it now', 'Fix all three', 'Fix the root cause first', 'Yes, fix it', 'Fix it on the server',
    'One more round', 'Allow one more round', 'Grant one scoped fix-check', 'One short review of just these fixes',
    'Rerun the test gate once', 'Re-check on the fixed code',
    'Ship it here', 'Ship inline here',
  ])('%s', (label) => { expect(looksRoutine(card(label))).toBe(true); });

  test('without a marker, by its words', () => {
    expect(looksRoutine(card('Fix it now', { id: undefined }))).toBe(true);
    expect(looksRoutine(card('Fix it now', { id: undefined, header: 'Fireplace', question: 'The hood came out in the wall color. What now?' }))).toBe(false);
  });
});

describe('goes straight to the user', () => {
  test.each([
    'Ship it named', 'Ship as is', 'Accept the risk', 'Hand off to a child now', 'Post it unchanged',
    'Fix #1, note #2', 'Fix our half only', 'Fix it, raise the cap', 'Fix it and merge', 'Fix now, rest to PR 2',
    'Rule it closed as fixed', 'Fix neither',
  ])('%s', (label) => { expect(looksRoutine(card(label))).toBe(false); });

  test("another skill's card, and no single recommended option", () => {
    expect(looksRoutine(card('Fix it now', { id: 'plan-eng-scope' }))).toBe(false);
    expect(looksRoutine(card('Fix it now', { options: [{ label: 'A) Fix it now' }, { label: 'B) Stop' }] }))).toBe(false);
    expect(looksRoutine(card('Fix it now', { options: [{ label: 'A) Fix it now (recommended)' }, { label: 'B) Fix it later (recommended)' }] }))).toBe(false);
  });
});

describe('the rule the session reads', () => {
  test.each([
    'leaves a known problem in', 'fixes only part', 'different ways to fix', 'past a spend cap', 'a second extra round', 'money', 'what customers read or receive', 'design',
    'stored data', 'a migration', 'security or access', 'scope', 'a flag', 'production', 'outside the branch', 'merges',
    'a permission check refused', 'In doubt, ask',
  ])('asks about: %s', (words) => { expect(ROUTINE_REMINDER.slice(ROUTINE_REMINDER.indexOf('ASK when'))).toContain(words); });

  test('says how to ask, where to list a pick, and that it approves nothing', () => {
    expect(ROUTINE_REMINDER).toContain('send the same card again now: it goes straight to the user');
    expect(ROUTINE_REMINDER).toContain('"Decided without asking"');
    expect(ROUTINE_REMINDER).toContain('at most the second fix or extra round');
    expect(ROUTINE_REMINDER.slice(0, ROUTINE_REMINDER.indexOf('ASK when'))).toContain('it is the FIRST extra round of this ship');
    expect(ROUTINE_REMINDER).toContain('cite the ruling the project docs record');
    expect(ROUTINE_REMINDER).toContain("not the user's approval of anything");
    expect(ROUTINE_REMINDER).toContain('Never write words they did not say');
  });
});
