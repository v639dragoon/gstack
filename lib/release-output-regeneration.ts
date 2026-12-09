import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from './spawn-sync';

/**
 * An unstamped head may regenerate a release output (a generator change, for
 * example) as long as what it committed is exactly what the policy's
 * release_tool produces at its merge base's VERSION (the head's own, since
 * VERSION is unchanged on this path; the base tip may have stamped since):
 * the slot's restamp regenerates it anyway. Runs the head's tool in a
 * throwaway worktree with that VERSION and compares each changed output byte
 * for byte, reading the tool's output from a file (first 4 KB) so a lingering
 * child cannot hold the gate open, and killing a tool that outlives the limit
 * with SIGKILL so one that ignores TERM cannot either. A stamp (new
 * VERSION inside the output) differs, so it still classifies as stamped, and
 * so does an output the tool never writes (it is removed before the run).
 * The tool is head code: it runs with a bare environment (no tokens), no
 * node_modules link, and a short timeout, and its outputs are read only from
 * the staging worktree.
 */
const TOOL_ENV_KEYS = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'BUN_INSTALL', 'SystemRoot', 'TEMP', 'TMP'];
export function regeneratedAtBase(o: { repoRoot: string; head: string; baseVersion: string; tool: string; outputs: string[]; timeoutMs?: number }): { kind: 'same' } | { kind: 'differs'; files: string[] } | { kind: 'error'; reason: string } {
  const timeoutMs = o.timeoutMs ?? 120_000;
  if (!o.baseVersion.trim()) return { kind: 'error', reason: 'the merge base has no VERSION to regenerate the release outputs at' };
  let staging: string;
  try { staging = fs.mkdtempSync(path.join(os.tmpdir(), 'version-gate-regen-')); } catch (e) { return { kind: 'error', reason: `cannot create a staging directory to regenerate the release outputs: ${e instanceof Error ? e.message : String(e)}` }; }
  try {
    const add = spawnSync('git', ['worktree', 'add', '--detach', '-q', staging, o.head], { cwd: o.repoRoot, encoding: 'utf8', timeout: 30_000 });
    if (add.status !== 0) return { kind: 'error', reason: `cannot stage ${o.head.slice(0, 12)} to regenerate its release outputs: ${(add.stderr || '').trim().slice(0, 200)}` };
    fs.rmSync(path.join(staging, 'VERSION'), { force: true });
    fs.writeFileSync(path.join(staging, 'VERSION'), o.baseVersion);
    for (const f of o.outputs) fs.rmSync(path.join(staging, f), { force: true });
    const env: NodeJS.ProcessEnv = { GSTACK_RESTAMP_VERSION: o.baseVersion.trim(), GSTACK_RESTAMP_STAGING: '1' };
    for (const key of TOOL_ENV_KEYS) if (process.env[key] !== undefined) env[key] = process.env[key];
    const logPath = path.join(os.tmpdir(), path.basename(staging) + '.log');
    const log = fs.openSync(logPath, 'w');
    let run: ReturnType<typeof spawnSync>;
    try { run = spawnSync('sh', ['-c', o.tool], { cwd: staging, stdio: ['ignore', log, log], timeout: timeoutMs, killSignal: 'SIGKILL', env }); } finally { fs.closeSync(log); }
    const output = (() => {
      try { const fd = fs.openSync(logPath, 'r'); try { const buf = Buffer.alloc(4096); return buf.subarray(0, fs.readSync(fd, buf)).toString('utf8'); } finally { fs.closeSync(fd); } } catch { return ''; } finally { fs.rmSync(logPath, { force: true }); }
    })();
    if (run.status !== 0) {
      const timedOut = run.signal !== null || (run.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
      const how = run.status !== null ? `exited ${run.status}` : timedOut ? `was killed at the ${Math.round(timeoutMs / 1000)}s limit` : (run.error?.message ?? 'did not exit');
      return { kind: 'error', reason: `release_tool \`${o.tool}\` ${how} at ${o.head.slice(0, 12)} with its merge base's VERSION, so its release outputs cannot be told from a stamp: ${output.trim().slice(0, 200)}` };
    }
    const files = o.outputs.filter(f => {
      const committed = spawnSync('git', ['show', `${o.head}:${f}`], { cwd: o.repoRoot, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
      let generated: Buffer | null = null;
      try { generated = fs.readFileSync(path.join(staging, f)); } catch { generated = null; }
      return committed.status !== 0 || generated === null || !committed.stdout.equals(generated);
    });
    return files.length ? { kind: 'differs', files } : { kind: 'same' };
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', staging], { cwd: o.repoRoot, timeout: 30_000 });
    fs.rmSync(staging, { recursive: true, force: true });
    spawnSync('git', ['worktree', 'prune'], { cwd: o.repoRoot, timeout: 30_000 });
  }
}
