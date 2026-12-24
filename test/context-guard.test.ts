import { afterEach, describe, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { carryOnMessage } from '../bin/gstack-context-guard.ts';
const root = join(import.meta.dir, '..'),
  bin = join(root, 'bin/gstack-context-guard'),
  dirs: string[] = [];
function go(tokens: number, session = 's') {
  const d = mkdtempSync(join(tmpdir(), 'guard-'));
  dirs.push(d);
  const t = join(d, 't.jsonl');
  writeFileSync(
    t,
    JSON.stringify({
      type: 'assistant',
      message: {
        usage: { input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }) + '\n',
  );
  const run = () =>
    spawnSync(bin, {
      timeout: 30_000,
      input: JSON.stringify({ transcript_path: t, session_id: session }),
      encoding: 'utf8',
      env: {
        ...process.env,
        GSTACK_STATE_DIR: d,
        GSTACK_CONTEXT_WARN: '100',
        GSTACK_CONTEXT_HANDOFF: '200',
      },
    });
  return { run, d };
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
describe('context guard', () => {
  test('below is silent, warn and handoff emit once, garbage is silent', () => {
    expect(go(99).run().stdout).toBe('');
    const w = go(100);
    const warned = w.run().stdout;
    expect(warned).toContain('CONTEXT GUARD');
    expect(warned).toContain('Tell the user in chat now');
    expect(w.run().stdout).toBe('');
    const h = go(200);
    expect(h.run().stdout).toContain('Hand off now');
    expect(h.run().stdout).toBe('');
    expect(spawnSync(bin, { input: 'garbage', encoding: 'utf8', timeout: 30_000 }).stdout).toBe('');
  });
});

describe('carry-on mode', () => {
  function session() {
    const d = mkdtempSync(join(tmpdir(), 'guard-carry-'));
    dirs.push(d);
    const t = join(d, 't.jsonl');
    const row = (tokens: number, extra: any = {}, message: any = {}) =>
      appendFileSync(t, JSON.stringify({ type: 'assistant', ...extra, message: { usage: { input_tokens: tokens }, ...message } }) + '\n');
    const run = (input: any = {}) =>
      spawnSync(bin, {
        timeout: 30_000,
        input: JSON.stringify({ transcript_path: t, session_id: 's', ...input }),
        encoding: 'utf8',
        env: { ...process.env, GSTACK_STATE_DIR: d, GSTACK_CONTEXT_WARN: '1000', GSTACK_CONTEXT_CARRY_ON: '1' },
      }).stdout;
    return { d, row, run };
  }
  test('orders one save past the line, keeps the session working, and never writes a handoff marker', () => {
    const { d, row, run } = session();
    row(999);
    expect(run()).toBe('');
    row(1000);
    const out = run();
    expect(out).toContain('Save a checkpoint and keep working');
    expect(out).not.toContain('Hand off now');
    expect(run()).toBe('');
    row(900_000);
    expect(run()).toBe('');
    expect(existsSync(join(d, 'context-guard', 's.save'))).toBe(true);
    expect(existsSync(join(d, 'context-guard', 's.handoff'))).toBe(false);
  });
  test('each compaction re-arms the next save; a small dip does not', () => {
    const { row, run } = session();
    row(1000);
    expect(run()).toContain('CONTEXT GUARD');
    row(800);
    expect(run()).toBe('');
    row(1000);
    expect(run()).toBe('');
    row(200);
    expect(run()).toBe('');
    row(1000);
    expect(run()).toContain('CONTEXT GUARD');
  });
  test('subagent calls and synthetic rows neither take the order nor re-arm it', () => {
    const { row, run } = session();
    row(1000);
    expect(run({ agent_id: 'a1' })).toBe('');
    expect(run()).toContain('CONTEXT GUARD');
    row(10, { isSidechain: true });
    row(0, {}, { model: '<synthetic>' });
    expect(run()).toBe('');
    row(1000);
    expect(run()).toBe('');
  });
  test('the message names the installed command and a ship in progress finishes in place', () => {
    const m = carryOnMessage(330_000, 330_000, 'gstack-context-save', true);
    expect(m).toContain('run /gstack-context-save with');
    expect(m).toContain('do not ask the user to type /clear');
    expect(m).toContain('finish it in place');
    expect(carryOnMessage(1, 1)).not.toContain('/ship');
    expect(readFileSync(`${bin}.ts`, 'utf8')).toMatch(/^export const CARRY_ON_ENV =/m);
  });
});
