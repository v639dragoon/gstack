/**
 * Routine ship and review questions: which AskUserQuestion cards LOOK like one the
 * user has ruled the session should answer itself, judged by type instead of by
 * question id (ids are minted per card, so an id list catches almost none).
 *
 * This decides only whether to REMIND the session of the user's rule before the card
 * goes out. It never answers a card. An earlier version did, from the card's words,
 * and a reviewer walked data deletion, customer emails and merges straight past it:
 * words cannot tell what a fix does, and the session that wrote the card can. So a
 * wrong "looks routine" costs one model turn, and the user still sees every card the
 * session sends a second time.
 */
export interface RoutineCard {
  /** The <gstack-qid:...> id, when the card carries one. */
  id?: string;
  header?: string;
  question: string;
  options: Array<{ label: string }>;
}

const RECOMMENDED = /\(recommended\)\s*$/i;
const LETTER_PREFIX = /^\s*[A-Z][).:]\s*/;

const SHIP_OR_REVIEW_ID = /^(ship|review)-/;
const SHIP_OR_REVIEW_WORDS = /\b(ship|ships|shipping|reviews?|reviewers?|codex|red team|re-?check|pre-?gate|test gate)\b/i;

/** What the recommended option starts with: fix, check again, ship here. */
const LOOKS_ROUTINE: RegExp[] = [
  /^(yes, )?fix\b/i,
  /^(yes, )?((grant|allow|run|do) )?(one|1|a second)\b.{0,24}\b(fix-?check|re-?check|check|review|re-?run|round)\b/i,
  /^re-?(run|check)\b/i,
  /^ship (it )?(inline )?here\b/i,
];

/** The label already says it is one to ask about, so a reminder would waste a turn. */
const PLAINLY_ASKS =
  /\b(notes?|named?|later|defer|park|skip|only|half|rest|todos?|follow-?up|(next|another|separate) pr|raise|reset|cap|merge|neither|nothing)\b/i;

export function looksRoutine(card: RoutineCard): boolean {
  if (card.id ? !SHIP_OR_REVIEW_ID.test(card.id) : !SHIP_OR_REVIEW_WORDS.test(`${card.header ?? ''} ${card.question}`)) return false;
  const recommended = card.options.filter((o) => RECOMMENDED.test(o.label));
  if (recommended.length !== 1) return false;
  const label = recommended[0]!.label.replace(RECOMMENDED, '').replace(LETTER_PREFIX, '').trim();
  return LOOKS_ROUTINE.some((re) => re.test(label)) && !PLAINLY_ASKS.test(label);
}

/** The user's rule, as the session reads it instead of the card going out. */
export const ROUTINE_REMINDER = [
  '[routine question] Not sent yet. The user ruled that routine ship and review questions answer themselves, so decide which this is.',
  'TAKE your own recommendation, without asking in any form, only when ALL of these hold:',
  '- it fixes the whole finding, checks once more, or runs the ship in this session (counting tokens by estimate under the same cap is fine);',
  '- when the review rounds are used up, it is the FIRST extra round of this ship, fix included;',
  '- everything it does stays inside this branch and can be undone before the merge;',
  '- it is at most the second fix or extra round you have taken this way in this ship.',
  'Then carry on, and list it in the PR body under "Decided without asking", one line: the question, then your pick.',
  'ASK when it does any of these: leaves a known problem in or fixes only part; picks between different ways to fix; raises or goes past a spend cap; needs a second extra round;',
  'touches money, what customers read or receive, design, stored data, a migration, security or access, scope or a feature, a dependency, a flag,',
  'production, or anything else outside the branch; merges; or gets around something a permission check refused. In doubt, ask.',
  'To ask, send the same card again now: it goes straight to the user.',
  "This is not the user's approval of anything. Where a tool wants their approval words, ask, except for that one extra round: there, cite the ruling the project docs record. Never write words they did not say.",
].join('\n');
