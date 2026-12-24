import { resolveStateRoot } from '../lib/state-root';
import * as fs from 'fs';
import * as path from 'path';
import { shipInProgress } from '../lib/ship-in-progress';
import { installedCommand } from '../lib/installed-command';
/**
 * gstack-context-guard — PostToolUse hook. Reads the session transcript's
 * latest usage, and past GSTACK_CONTEXT_WARN / GSTACK_CONTEXT_HANDOFF tokens
 * emits ONE instruction per kind per session (marker files under
 * $GSTACK_HOME/context-guard/<session>.<kind>). The marker body records the
 * token count and time of the crossing; bin/gstack-context-fence reads the
 * `.handoff` marker to refuse a new expensive dispatch until a checkpoint
 * newer than the marker exists. Hook failures are silent by contract.
 *
 * Carry-on mode (GSTACK_CONTEXT_CARRY_ON=1) is for a host that lets Claude
 * Code compact by itself: past GSTACK_CONTEXT_WARN it orders one checkpoint
 * and tells the model to keep working. It has no handoff line and never writes
 * a `.handoff` marker, so the fence never asks. The `.save` marker is dropped
 * once the context has fallen well below the line (a compaction), so the next
 * climb orders the next checkpoint.
 */
// dohma's .claude/settings.json greps this file for the line-start declaration
// below before asking for carry-on mode, so an older install, which would
// ignore the variable and tell the session to wrap up, is never run that way.
export const CARRY_ON_ENV = 'GSTACK_CONTEXT_CARRY_ON';
export const REARM_BELOW = 0.75;
export const CONTINUITY_FIELDS =
  'objective, acceptance criteria, completed work, remaining work, decisions, current branch/worktree and commit, dirty changes, running workers, verification evidence, next action';
export const SHIP_FINISHES =
  'A /ship is in progress on this checkout: finish it through its PR and final report first and do not stop or split it for context (user ruling; the context fence lets its dispatches through); the steps below come after the ship ends.';
export function messages(tokens: number, warn: number, handoff: number, shipRunning = false) {
  const lead = shipRunning ? `${SHIP_FINISHES} ` : '';
  return {
    warn: `CONTEXT GUARD: ${tokens} tokens (>= ${Math.round(warn / 1000)}k). ${lead}Tell the user in chat now that this session crossed ${Math.round(warn / 1000)}k and you are wrapping up (the user cannot see this warning). Refresh the task ledger now (Completed / Remaining / Current SHA / Next action) and prepare a compact checkpoint (/context-save) carrying: ${CONTINUITY_FIELDS}. Finish the current gate; plan the split at the next natural boundary (a /ship in progress is never a boundary: the split comes after it).`,
    handoff: `CONTEXT GUARD: ${tokens} tokens (>= ${Math.round(handoff / 1000)}k). ${lead}Hand off now: finish the active operation safely (never kill a running worker or discard an unfinished gate result), update the ledger, then run /context-save with: ${CONTINUITY_FIELDS}. Until that checkpoint exists, gstack-context-fence asks the user's permission before any new worker, review, planning or Codex dispatch in this session. Once it is saved, ask the user to type /clear: in the cleared session the resume hook cues /context-restore.`,
  };
}
export function carryOnMessage(tokens: number, warn: number, command = 'context-save', shipRunning = false) {
  const ship = shipRunning ? ' A /ship is in progress on this checkout: save between two of its steps and finish it in place.' : '';
  return `CONTEXT GUARD: ${tokens} tokens (>= ${Math.round(warn / 1000)}k). Save a checkpoint and keep working. At the next safe point in this turn (never kill a running worker or discard an unfinished gate result) update the task ledger and run /${command} with: ${CONTINUITY_FIELDS}. Then carry on with the task in the same turn. Do not stop or wrap up, and do not ask the user to type /clear or anything else: Claude Code compacts this session by itself soon after this line, and the resume hook then reloads this checkpoint.${ship}`;
}
function rearm(marker: string) {
  try {
    fs.unlinkSync(marker);
  } catch {
    /* not armed */
  }
}
async function main() {
  try {
    const hook = JSON.parse(await Bun.stdin.text());
    if (
      typeof hook.transcript_path !== 'string' ||
      typeof hook.session_id !== 'string' ||
      !hook.session_id
    )
      return;
    const carryOn = process.env[CARRY_ON_ENV] === '1';
    // A subagent shares this session's id and transcript; the order is the lead's.
    if (carryOn && hook.agent_id) return;
    const fd = fs.openSync(hook.transcript_path, 'r'),
      size = fs.fstatSync(fd).size,
      n = Math.min(size, 256 * 1024),
      buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    if (size > n) lines.shift();
    let usage: any = null;
    for (const line of lines) {
      try {
        const r = JSON.parse(line);
        // Subagent rows and all-zero synthetic rows are not this session's context size.
        if (carryOn && (r?.isSidechain || r?.message?.model === '<synthetic>')) continue;
        if (r?.message?.usage) usage = r.message.usage;
      } catch {}
    }
    if (!usage) return;
    const tokens =
      Number(usage.input_tokens || 0) +
      Number(usage.cache_creation_input_tokens || 0) +
      Number(usage.cache_read_input_tokens || 0);
    const warn = Number(process.env.GSTACK_CONTEXT_WARN || 250000),
      handoff = Number(process.env.GSTACK_CONTEXT_HANDOFF || 300000);
    const dir = path.join(
      resolveStateRoot(),
      'context-guard',
    );
    fs.mkdirSync(dir, { recursive: true });
    let kind: 'warn' | 'handoff' | 'save' | null = null;
    const markerFor = (k: string) => path.join(dir, `${hook.session_id.replace(/[^a-zA-Z0-9._-]/g, '_')}.${k}`);
    if (carryOn) {
      if (tokens >= warn) kind = 'save';
      else if (tokens < warn * REARM_BELOW) rearm(markerFor('save'));
    } else if (tokens >= handoff) kind = 'handoff';
    else if (tokens >= warn) kind = 'warn';
    if (!kind) return;
    const cwd = typeof hook.cwd === 'string' && hook.cwd ? hook.cwd : process.cwd();
    const root = path.dirname(path.dirname(Bun.fileURLToPath(import.meta.url)));
    const msg =
      kind === 'save'
        ? carryOnMessage(tokens, warn, installedCommand(root, 'context-save'), shipInProgress(cwd))
        : messages(tokens, warn, handoff, shipInProgress(cwd))[kind];
    const marker = markerFor(kind);
    try {
      fs.writeFileSync(marker, JSON.stringify({ tokens, ts: new Date().toISOString(), kind }) + '\n', { flag: 'wx' });
    } catch {
      return;
    }
    console.log(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: msg },
      }),
    );
  } catch {
    /* hook failures must be silent and never block Claude Code */
  }
}
if (import.meta.main) await main();
