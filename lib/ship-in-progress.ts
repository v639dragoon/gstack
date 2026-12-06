/**
 * ship-in-progress — is a /ship run mid-flight on this checkout? Read by the context guard and the context fence:
 * a ship that is under way finishes past the context handoff line instead of being interrupted for a fresh session,
 * because splitting a ship costs more than finishing it (a re-established session re-reads the diff, the plan and the
 * gate records before it can carry on). Ruled by the user 2026-12-05.
 *
 * Mid-ship means this checkout's run record (lib/ship-run-record.ts) is `open` or `stopped` (a stopped run is waiting on
 * the user and resumes the same ship) AND it beat within SHIP_IN_PROGRESS_MS. The age bound keeps a run nobody ended
 * from switching the fence off in that worktree for good: past it the record still holds every other /ship guard, but the
 * context fence goes back to asking. A legacy marker or an unreadable record does not count (it proves no live run).
 * Any failure answers false, so the fence keeps asking (its normal behaviour).
 */
import { readRunRecord } from './ship-run-record';

export const SHIP_IN_PROGRESS_MS = 6 * 60 * 60_000;

export function shipInProgress(cwd: string, now = Date.now(), file?: string): boolean {
  try {
    const read = file === undefined ? readRunRecord(cwd) : readRunRecord(cwd, file);
    if (read.kind !== 'record') return false;
    const { state, beat_at } = read.record;
    if (state !== 'open' && state !== 'stopped') return false;
    const beat = Date.parse(beat_at);
    return Number.isFinite(beat) && now - beat <= SHIP_IN_PROGRESS_MS;
  } catch {
    return false;
  }
}
