/** Context RESUME: after compact, resume or /clear only this lane's fresh
 * checkpoint is injected (saved by this session, or on this branch). Another
 * lane's checkpoint is never injected, whatever the source. */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { CLEAR_MAX_AGE_MS, instruction, pick, restoreCommand } from '../bin/gstack-context-resume.ts';
const resume = join(import.meta.dir, '..', 'bin', 'gstack-context-resume'),
  slugBin = join(import.meta.dir, '..', 'bin', 'gstack-slug'),
  dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
function tmp(prefix: string) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}
function ckpt(dir: string, name: string, branch: string, ageMs: number, session?: string) {
  writeFileSync(join(dir, name), `---\nbranch: ${branch}\n${session ? `session_id: ${session}\n` : ''}---\n## Working on: ${name}\n`);
  const t = new Date(Date.now() - ageMs);
  utimesSync(join(dir, name), t, t);
  return join(dir, name);
}
describe('pick (pure)', () => {
  test('takes the newest fresh checkpoint of the current branch, never another lane', () => {
    const d = tmp('resume-ck-');
    const mine = ckpt(d, '20260101-mine.md', 'lane-a', 60_000);
    ckpt(d, '20260102-other.md', 'lane-b', 1000);
    expect(pick(d, 'lane-a')).toBe(mine);
    expect(pick(d, 'lane-c')).toBeNull();
    expect(pick(d, null)).toBeNull();
    ckpt(d, '20260101-mine.md', 'lane-a', CLEAR_MAX_AGE_MS + 60_000);
    expect(pick(d, 'lane-a')).toBeNull();
  });
  test('a busy day of other lanes never hides or replaces this lane', () => {
    const d = tmp('resume-ck-');
    const mine = ckpt(d, '20260101-mine.md', 'lane-a', 60_000);
    for (let i = 0; i < 60; i++) ckpt(d, `20260102-${String(i).padStart(3, '0')}.md`, `lane-${i}`, 1000);
    expect(pick(d, 'lane-a')).toBe(mine);
  });
  test("this session's own checkpoint wins, whatever branch it was saved on, within the age limit", () => {
    const d = tmp('resume-ck-');
    const own = ckpt(d, '20260101-own.md', 'lane-worktree', 60_000, 'sess-1');
    const branch = ckpt(d, '20260102-branch.md', 'main', 1000, 'sess-2');
    expect(pick(d, 'main', 'sess-1')).toBe(own);
    expect(pick(d, 'main', 'sess-3')).toBe(branch);
    expect(pick(d, 'lane-c', 'sess-3')).toBeNull();
    ckpt(d, '20260101-own.md', 'lane-worktree', CLEAR_MAX_AGE_MS + 60_000, 'sess-1');
    expect(pick(d, 'main', 'sess-1')).toBe(branch);
  });
  test('a detached HEAD is not a lane, and only the frontmatter names one', () => {
    const d = tmp('resume-ck-');
    ckpt(d, '20260101-detached.md', 'HEAD', 1000);
    expect(pick(d, 'HEAD')).toBeNull();
    writeFileSync(join(d, '20260102-body.md'), '---\nbranch: lane-b\n---\nbranch: lane-a\nsession_id: sess-1\n');
    expect(pick(d, 'lane-a', 'sess-1')).toBeNull();
  });
  test('the cue names the installed restore command (prefix mode patches the name: line)', () => {
    const root = tmp('resume-cmd-');
    expect(restoreCommand(root)).toBe('context-restore');
    mkdirSync(join(root, 'context-restore'));
    writeFileSync(join(root, 'context-restore', 'SKILL.md'), '---\nname: gstack-context-restore\npreamble-tier: 2\n---\n');
    expect(restoreCommand(root)).toBe('gstack-context-restore');
    expect(instruction('clear', 'x.md', restoreCommand(root))).toContain('run /gstack-context-restore before anything else');
    expect(instruction('resume', 'x.md', 'gstack-context-restore')).toContain('run /gstack-context-restore for the full text');
  });
  test('the clear instruction runs /context-restore; the compact one keeps the session working', () => {
    expect(instruction('clear', 'x.md')).toContain('run /context-restore before anything else');
    expect(instruction('clear', 'x.md')).toContain('unrelated work');
    const compact = instruction('compact', 'x.md');
    expect(compact).toContain('CONTEXT RESUME (compact)');
    expect(compact).toContain('Keep working now');
    expect(compact).toContain('do not ask the user to type anything');
  });
  test('the line-start declarations a host greps for are present', () => {
    const src = readFileSync(`${resume}.ts`, 'utf8');
    expect(src).toMatch(/^export const CLEAR_MAX_AGE_MS =/m);
    expect(src).toMatch(/^export const LANE_GATE_ALL_SOURCES = true;$/m);
  });
});
describe('resume hook end to end', () => {
  test.each(['clear', 'compact', 'resume'])('%s injects this lane\'s checkpoint and stays silent without one', (source) => {
    const repo = tmp('resume-repo-'), state = tmp('resume-state-');
    for (const a of [['init', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 'T'], ['remote', 'add', 'origin', 'https://github.com/acme/widget.git']])
      spawnSync('git', a, { cwd: repo, timeout: 30_000 });
    writeFileSync(join(repo, 'x.ts'), 'x\n');
    spawnSync('git', ['add', '.'], { cwd: repo, timeout: 30_000 });
    spawnSync('git', ['commit', '-m', 'base'], { cwd: repo, timeout: 30_000 });
    const env = { ...process.env, GSTACK_STATE_ROOT: state };
    const slugResult = spawnSync(slugBin, ['--get', 'SLUG'], { cwd: repo, env, encoding: 'utf8', timeout: 30_000 });
    expect(slugResult.status, slugResult.stderr).toBe(0);
    expect(slugResult.stdout.trim()).toMatch(/^acme-widget(?:-[0-9a-f]+)?$/);
    const ck = join(state, 'projects', slugResult.stdout.trim(), 'checkpoints');
    mkdirSync(ck, { recursive: true });
    const run = () =>
      spawnSync(resume, {
        timeout: 30_000,
        input: JSON.stringify({ source, cwd: repo, session_id: 's' }),
        encoding: 'utf8',
        cwd: repo,
        env,
      }).stdout;
    ckpt(ck, '20260102-other.md', 'lane-b', 1000);
    expect(run()).toBe('');
    ckpt(ck, '20260101-main.md', 'main', 1000);
    const out = run();
    expect(out).toContain(`CONTEXT RESUME (${source})`);
    expect(out).toContain('20260101-main.md');
    expect(out).toContain('Working on: 20260101-main.md');
    // saved by this very session from another worktree
    ckpt(ck, '20260100-own.md', 'lane-worktree', 1000, 's');
    expect(run()).toContain('20260100-own.md');
  });
});
