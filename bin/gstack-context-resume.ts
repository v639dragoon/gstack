import { resolveStateRoot } from '../lib/state-root';
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from '../lib/spawn-sync';
import { runScriptSync } from '../lib/script-invocation';
import { installedCommand } from '../lib/installed-command';
/**
 * gstack-context-resume — SessionStart hook (matcher: compact|resume|clear).
 * After an auto-compaction, a resumed session or a /clear it injects the head
 * of this lane's newest checkpoint (what /context-save wrote) so the
 * continuity fields survive without a manual /context-restore. Parallel
 * sessions of one project share one checkpoint directory, so for EVERY source
 * a checkpoint qualifies only when it was saved within CLEAR_MAX_AGE_MS and
 * either by this very session (the session_id: stamp) or on the current
 * branch. There is no cross-branch fallback: nothing is better than another
 * lane's work. Silent when nothing qualifies. Bounded to MAX_LINES so the
 * injection never becomes its own context problem.
 */
export const MAX_LINES = 60;
// dohma's .claude/settings.json greps this file for the two line-start
// declarations below (a comment naming a constant does not match) before
// wiring /clear (the first) and compact|resume (the second) to this hook, so
// an older install that could inject another lane's checkpoint is never run
// for them. Renaming or reformatting either line silently turns that restore
// off there.
export const CLEAR_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const LANE_GATE_ALL_SOURCES = true;
function frontmatter(file: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(fs.readFileSync(file, 'utf8'));
  const out: Record<string, string> = {};
  for (const line of m ? m[1].split(/\r?\n/) : []) {
    const kv = /^([a-z_]+):\s*["']?([^"'\n]+?)["']?\s*$/.exec(line);
    if (kv && !(kv[1] in out)) out[kv[1]] = kv[2];
  }
  return out;
}
export function pick(dir: string, branch: string | null, session: string | null = null, now = Date.now()): string | null {
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().reverse();
  } catch {
    return null;
  }
  // A detached HEAD names no lane: every detached checkout reads "HEAD".
  const lane = branch && branch !== 'HEAD' ? branch : null;
  let onBranch: string | null = null;
  for (const f of files) {
    const full = path.join(dir, f);
    try {
      if (now - fs.statSync(full).mtimeMs > CLEAR_MAX_AGE_MS) continue;
      const fm = frontmatter(full);
      if (session && fm.session_id === session) return full;
      if (!onBranch && lane && fm.branch === lane) onBranch = full;
    } catch {
      /* a checkpoint removed or unreadable mid-scan is skipped */
    }
  }
  return onBranch;
}
export function restoreCommand(root: string): string {
  return installedCommand(root, 'context-restore');
}
export function instruction(source: string | undefined, file: string, command = 'context-restore'): string {
  if (source === 'clear')
    return `CONTEXT RESUME (clear): the newest checkpoint for this branch is ${file}. Unless the user's first message clearly starts unrelated work, run /${command} before anything else and continue from its Remaining Work and next action.`;
  if (source === 'compact')
    return `CONTEXT RESUME (compact): this session's newest checkpoint is ${file}. Keep working now from the compaction summary and this checkpoint's Remaining Work and next action; work done after the checkpoint was saved is only in the summary, so where they differ follow the summary. Do not stop, and do not ask the user to type anything, because of the compaction; run /${command} for the full text.`;
  return `CONTEXT RESUME (${source ?? 'start'}): newest checkpoint ${file}. Continue from its Remaining Work and next action; run /${command} for the full text.`;
}
async function main() {
  try {
    const hook = JSON.parse(await Bun.stdin.text());
    const home =
      resolveStateRoot();
    const cwd = typeof hook.cwd === 'string' && hook.cwd ? hook.cwd : process.cwd();
    const slugOut = runScriptSync(path.join(path.dirname(Bun.fileURLToPath(import.meta.url)), 'gstack-slug'), [], {
      cwd,
      encoding: 'utf8',
      timeout: 4000,
      env: { ...process.env, GSTACK_HOME: home },
    }).stdout;
    const slug = /^SLUG=(.+)$/m.exec(slugOut || '')?.[1]?.trim();
    if (!slug) return;
    const branch =
      spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, encoding: 'utf8', timeout: 4000 }).stdout?.trim() ||
      null;
    const file = pick(path.join(home, 'projects', slug, 'checkpoints'), branch, typeof hook.session_id === 'string' ? hook.session_id : null);
    if (!file) return;
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const body = lines.slice(0, MAX_LINES).join('\n') + (lines.length > MAX_LINES ? '\n[...]' : '');
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: `${instruction(hook.source, file, restoreCommand(path.dirname(path.dirname(Bun.fileURLToPath(import.meta.url)))))}\n\n${body}`,
        },
      }),
    );
  } catch {
    /* fail-open */
  }
}
if (import.meta.main) await main();
