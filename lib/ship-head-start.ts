/**
 * A lane's head start: gstack-ship-preflight runs it BESIDE Step 5's pregate instead of after it, so a ship waits for the longer
 * of the two and not for their sum. Nothing is skipped and no verdict loosens:
 *
 * - A repository opts in per command, in the branch's own package.json: `"gstack": { "headStartLanes": ["npm run test:local"] }`.
 *   The command must match a --lane byte for byte. It is timing only (the lane was going to run anyway), so it is read from the
 *   checkout and not from the base, and a branch whose command cannot keep the contract below has no entry.
 * - The command runs with GSTACK_PREGATE_OVERLAP=1, the contract `overlap_runners` already has (docs/pregate.md): it must put no
 *   heavy work on this machine, where the pregate's browser tests run, and exits 75 (nothing ran) when it would have to. The lane
 *   then runs after the pregate, as it always did. Every other non-zero exit is the lane's verdict, never retried.
 * - A pass counts only through gstack-evidence: the lane is asked for again after the pregate with --reuse, which accepts a counted
 *   pass at the working tree as it is THEN and runs the lane when there is none.
 * - A browser test server can rewrite a tracked file while it runs (`next dev` and next-env.d.ts) and put it back when it stops, so
 *   the lane's closing fingerprint is taken once the pregate has ended (gstack-evidence run --settle).
 * - A pregate that stops the ship stops the lane too, and a lane that had already finished is still reported.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { binAsync, laneLine, laneResult, mappedLanes, type LaneResult } from './ship-bin-common';

type Lane = { label: string; command: string };

/** The exit code of a command that ran nothing because it could not run beside the pregate. */
export const NOTHING_RAN = 75;
/** After a pregate STOP: how long a lane that has already finished gets to write its record before it is stopped. */
const RECORD_WAIT_MS = 5_000;
/** A stopped lane may hold a rented machine; this is its time to hand it back (dohma's lane allows its own delete call 30 s). */
const STOP_GRACE_MS = 35_000;

/** The commands the checkout's package.json lets start early; anything that is not a list of strings is none. */
export function headStartCommands(root: string): string[] {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).gstack?.headStartLanes;
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string') : [];
  } catch { return []; }
}

export interface HeadStart {
  /** The pregate has ended: lanes may take their closing fingerprint. */
  settle(): void;
  /** Every lane in `list` order: an early verdict stands, a pass or a nothing-ran goes through `run`, and so does every other lane. */
  finish(list: Lane[], run: (list: Lane[]) => Promise<LaneResult[]>): Promise<{ results: LaneResult[]; lines: string[] }>;
  /** The pregate stopped the ship: stop what still runs, and say what each lane came to. */
  stop(): Promise<string[]>;
}

/** Starts the lanes the checkout lets start early, or null: none is declared, lanes run one at a time, or the base carries lanes from CI. */
export function startEarly(cwd: string, root: string, base: string, list: Lane[], concurrency: number, timeoutMs: number): HeadStart | null {
  const allowed = concurrency > 1 ? headStartCommands(root) : [];
  const early = list.filter(l => allowed.includes(l.command));
  if (!early.length || mappedLanes(cwd, base, list).size) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-head-start-'));
  const settled = path.join(dir, 'settled');
  const abort = new AbortController();
  const runs = new Map(early.map(l => [l, binAsync(cwd, 'gstack-evidence', ['run', '--reuse', '--settle', settled, '--label', l.label, '--', l.command], timeoutMs,
    { env: { GSTACK_PREGATE_OVERLAP: '1' }, signal: abort.signal, graceMs: STOP_GRACE_MS }).then(r => laneResult(l, r))] as const));
  const done = new Set<Lane>();
  for (const [l, r] of runs) void r.then(() => done.add(l));
  const ended = Promise.all(runs.values());
  void ended.then(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settle = () => { try { fs.writeFileSync(settled, ''); } catch { /* every lane has ended and the directory is gone */ } };
  return {
    settle,
    async finish(list, run) {
      const lines: string[] = [];
      const again = async (l: Lane, r: LaneResult): Promise<LaneResult> => {
        if (r.exit !== 0 && r.exit !== NOTHING_RAN) { lines.push(`HEAD_START: ${l.label} ran beside the pregate`); return r; }
        const [after] = await run([l]);
        lines.push(`HEAD_START: ${l.label} ${after!.reused ? 'ran beside the pregate' : r.exit === 0 ? 'passed beside the pregate but left no counted pass for this tree, so it ran again after it' : `could not run beside the pregate (exit ${NOTHING_RAN}), so it ran after it`}`);
        return after!;
      };
      const rest = list.filter(l => !runs.has(l));
      const [others, firsts] = await Promise.all([rest.length ? run(rest) : [], Promise.all([...runs].map(async ([l, r]) => [l, await again(l, await r)] as const))]);
      const byLane = new Map<Lane, LaneResult>([...rest.map((l, i) => [l, others[i]!] as const), ...firsts]);
      return { results: list.map(l => byLane.get(l)!), lines };
    },
    async stop() {
      settle();
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([ended, new Promise<void>(resolve => { timer = setTimeout(resolve, RECORD_WAIT_MS); })]);
      clearTimeout(timer);
      const finished = new Set(done);
      abort.abort();
      const results = await ended;
      return early.map((l, i) => !finished.has(l) ? `HEAD_START: ${l.label} stopped with the pregate`
        : results[i]!.exit === NOTHING_RAN ? `HEAD_START: ${l.label} could not run beside the pregate`
        : `HEAD_START: beside the pregate, ${laneLine(results[i]!).line}`);
    },
  };
}
