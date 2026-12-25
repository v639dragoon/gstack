/**
 * gstack-ship-preflight's head start: a lane the checkout names in package.json `gstack.headStartLanes` runs beside Step 5's
 * pregate (lib/ship-head-start.ts). The pregate here is real and runs one node test that logs when it starts and ends, so
 * "beside" and "after" are read from the order of one log file, never from how long anything took.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { headStartCommands } from '../lib/ship-head-start';
import { findFilesBySuffix, gitIn } from './helpers/scratch-repo';
import { lineOf, PREFLIGHT, shipFixture, type ShipFx } from './helpers/ship-bin-fixture';

setDefaultTimeout(60_000);
const fixtures: ShipFx[] = [];
const dirs: string[] = [];
afterEach(() => { while (fixtures.length) fixtures.pop()!.cleanup(); while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }); });

const POLICY = { runner: 'node --test {files}', dependencies: { 'README.md': [], 'CHANGELOG.md': [], 'package.json': [] } };
const PASS = `printf " 3 pass\\n 0 fail\\nRan 3 tests across 1 file. [5.00ms]\\n"`;
const COMMAND = 'sh lane.sh';

/** `gate` runs inside the pregate's one test, between its start and end log lines; `lane` is lane.sh. */
function setup(o: { lane: string; gate?: string; headStart?: unknown; policy?: Record<string, unknown> }) {
  const test = `const test = require('node:test');\nconst fs = require('node:fs');\nconst log = s => fs.appendFileSync(process.env.HS_LOG, s + '\\n');
const until = async s => { for (let i = 0; i < 300; i++) { if (fs.existsSync(process.env.HS_LOG) && fs.readFileSync(process.env.HS_LOG, 'utf8').includes(s)) return; await new Promise(r => setTimeout(r, 50)); } };
test('gate', async () => { log('gate start'); ${o.gate ?? "await until('lane start'); await new Promise(r => setTimeout(r, 300));"} log('gate end'); });\n`;
  const f = shipFixture({
    '.gstack/pregate.json': JSON.stringify({ ...POLICY, ...o.policy }) + '\n',
    'package.json': JSON.stringify({ name: 'fx', version: '1.0.0', ...(o.headStart === undefined ? { gstack: { headStartLanes: [COMMAND] } } : o.headStart ? { gstack: { headStartLanes: o.headStart } } : {}) }) + '\n',
    'lane.sh': `echo "lane start overlap=\${GSTACK_PREGATE_OVERLAP:-none}" >> "$HS_LOG"\n${o.lane}\n`,
  }, { 'test/gate.serial.test.js': test });
  fixtures.push(f);
  const log = path.join(f.root, 'order.log');
  const run = (...args: string[]) => f.run(PREFLIGHT, ['--tests-only', '--base', 'main', '--lanes', 'parallel', '--lane', `tests=${COMMAND}`, ...args], { HS_LOG: log });
  return { f, run, order: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [] };
}
const AFTER = { gate: 'await new Promise(r => setTimeout(r, 1500));' };

describe('gstack-ship-preflight head start', () => {
  // Value: protects=a declared lane runs while the pregate does, once, and its counted pass is the lane's verdict; fails_when=the lane waits for the
  //   pregate, runs twice, or passes with no count; why_new=lanes always waited, about 11 h a month on dohma; seam=lib/ship-head-start.ts; no_claim=the time saved
  test('a declared lane runs beside the pregate, once, and the other lane keeps its place in the order', () => {
    const s = setup({ lane: PASS });
    const r = s.run('--lane', `other=${PASS}`);
    expect(r.stdout + r.stderr).toContain('NEXT: Step 6');
    expect(r.status).toBe(0);
    expect(s.order().slice().sort()).toEqual(['gate end', 'gate start', 'lane start overlap=1']);
    expect(s.order().indexOf('lane start overlap=1')).toBeLessThan(s.order().indexOf('gate end'));
    expect(lineOf(r.stdout, 'HEAD_START')).toBe('HEAD_START: tests ran beside the pregate');
    expect(r.stdout.split('\n').filter(l => l.startsWith('LANE: ')).map(l => l.replace(/ log=.*$/, ''))).toEqual(['LANE: tests pass exit=0 tests_ran=3', 'LANE: other pass exit=0 tests_ran=3']);
    expect(r.stdout.trimEnd().split('\n').length).toBeLessThanOrEqual(30);
  });

  // Value: protects=a red found beside the pregate stops the ship and is never retried into a pass; fails_when=the lane runs a second time or the ship goes on;
  //   why_new=a second ask after the pregate could hide a flaky red; seam=HeadStart.finish; no_claim=whether the red is the branch's fault
  test('a red lane is the verdict and is not run again', () => {
    const s = setup({ lane: `[ -f "$HS_LOG.once" ] && { ${PASS}; exit 0; }; touch "$HS_LOG.once"; echo boom; exit 1` });
    const r = s.run();
    expect(r.status).toBe(3);
    expect(lineOf(r.stdout, 'LANE')).toMatch(/^LANE: tests FAIL exit=1 tests_ran=unknown log=\/\S+\.log$/);
    expect(fs.readFileSync(lineOf(r.stdout, 'LANE').split(' log=')[1]!, 'utf8')).toContain('boom');
    expect(r.stdout).toContain('Step 5 triage');
    expect(s.order().filter(l => l.startsWith('lane'))).toEqual(['lane start overlap=1']);
  });

  // Value: protects=a lane that cannot leave this machine runs after the pregate with the variable gone, and its own result counts; fails_when=75 is read as a
  //   failure or a pass, or the second run still sees the variable; why_new=the rented machine can be unavailable; seam=NOTHING_RAN; no_claim=why nothing ran
  test('exit 75 runs the lane after the pregate, without the variable, and that result counts', () => {
    const s = setup({ lane: `[ "$GSTACK_PREGATE_OVERLAP" = 1 ] && exit 75\n${PASS}` });
    const r = s.run();
    expect(r.status).toBe(0);
    expect(s.order().slice().sort()).toEqual(['gate end', 'gate start', 'lane start overlap=1', 'lane start overlap=none']);
    expect(s.order().at(-1)).toBe('lane start overlap=none');
    expect(s.order().indexOf('gate end')).toBe(s.order().length - 2);
    expect(lineOf(r.stdout, 'HEAD_START')).toBe('HEAD_START: tests could not run beside the pregate (exit 75), so it ran after it');
    const red = setup({ lane: `[ "$GSTACK_PREGATE_OVERLAP" = 1 ] && exit 75\nexit 1` });
    expect(lineOf(red.run().stdout, 'LANE')).toMatch(/^LANE: tests FAIL exit=1/);
  });

  // Value: protects=only a declared command moves, and only where lanes may run together; fails_when=an undeclared or malformed entry, a serial run or a base that
  //   carries lanes from CI starts a lane early; why_new=running heavy work beside browser tests breaks them; seam=startEarly; no_claim=none
  test('no entry, another command, serial lanes or a lane the base carries from CI: the lane waits for the pregate as before', () => {
    const profile = { workflow: 'free.yml', events: ['pull_request'], jobs: ['suite'], artifact: 'tested-tree', os: 'Linux' };
    const mapped = { run_profiles: { 'ci/free': profile }, ship_lanes_from: { [COMMAND]: { profiles: ['ci/free'], inventory: "printf 'test/a.test.ts\\n'" } } };
    for (const [headStart, policy, extra] of [[null, {}, []], [['sh other.sh'], {}, []], [undefined, {}, ['--lanes', 'serial']], [undefined, mapped, ['--run-uncarried-here']]] as const) {
      const s = setup({ lane: PASS, headStart, policy, ...AFTER });
      const r = s.run(...extra);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout.includes('CI_CARRY: none')).toBe(policy === mapped);
      expect(s.order()).toEqual(['gate start', 'gate end', 'lane start overlap=none']);
      expect(r.stdout).not.toContain('HEAD_START');
    }
  });

  // Value: protects=a package.json of any shape never stops preflight, and only strings count as commands; fails_when=a malformed entry throws or matches; why_new=the
  //   key is new and hand-written; seam=headStartCommands; no_claim=none
  test('a malformed list is no list', () => {
    const root = setup({ lane: PASS }).f.work;
    for (const [text, want] of [['{"gstack":{"headStartLanes":["a",2,null,"b"]}}', ['a', 'b']], ['{"gstack":{"headStartLanes":"a"}}', []], ['{"gstack":null}', []], ['{}', []], ['not json', []]] as const) {
      fs.writeFileSync(path.join(root, 'package.json'), text);
      expect(headStartCommands(root)).toEqual([...want]);
    }
  });

  // Value: protects=a pass with no test count is not taken from the early run, where nothing could vouch for it later; fails_when=the lane is reported from a row --reuse
  //   refuses; why_new=the early pass is read back through the ledger; seam=HeadStart.finish; no_claim=what an uncounted pass is worth
  test('a pass with no count runs again after the pregate, as a lane always did', () => {
    const s = setup({ lane: 'echo fine' });
    const r = s.run();
    expect(r.status).toBe(0);
    expect(s.order().filter(l => l.startsWith('lane'))).toEqual(['lane start overlap=1', 'lane start overlap=none']);
    expect(lineOf(r.stdout, 'HEAD_START')).toBe('HEAD_START: tests passed beside the pregate but left no counted pass for this tree, so it ran again after it');
    expect(lineOf(r.stdout, 'LANE')).toContain('pass (count unavailable)');
  });

  // Value: protects=a file the pregate's test server rewrites and restores does not cost a second run, and one left changed still stops the ship; fails_when=the closing
  //   fingerprint is taken while the file is rewritten, or a moved tree goes on to Step 6; why_new=next dev rewrites next-env.d.ts; seam=gstack-evidence run --settle; no_claim=none
  test('a tracked file rewritten during the pregate: restored, the early pass stands; left changed, the ship stops', () => {
    const rewrite = (after: string) => `await until('lane start'); const was = fs.readFileSync('README.md'); fs.writeFileSync('README.md', 'rewritten\\n'); log('rewritten'); await until('lane done'); await new Promise(r => setTimeout(r, 700)); ${after}`;
    const lane = `i=0; while [ "$GSTACK_PREGATE_OVERLAP" = 1 ] && ! grep -q rewritten "$HS_LOG" && [ $i -lt 300 ]; do sleep 0.05; i=$((i+1)); done\n${PASS}\necho "lane done" >> "$HS_LOG"`;
    const restored = setup({ lane, gate: rewrite(`fs.writeFileSync('README.md', was);`) });
    const ok = restored.run();
    expect(ok.status).toBe(0);
    expect(restored.order().filter(l => l.startsWith('lane start'))).toEqual(['lane start overlap=1']);
    expect(lineOf(ok.stdout, 'HEAD_START')).toBe('HEAD_START: tests ran beside the pregate');
    const left = setup({ lane, gate: rewrite('') });
    const moved = left.run();
    expect(moved.status).toBe(3);
    expect(lineOf(moved.stdout, 'PREGATE')).toBe('PREGATE: incomplete');
    expect(lineOf(moved.stdout, 'PREGATE_DETAIL')).toContain('working tree changed during the check');
    expect(moved.stdout).not.toContain('NEXT: Step 6');
  });

  // Value: protects=a pregate STOP stays the verdict, the lane does not outlive it, and it gets time to hand back what it holds; fails_when=the ship goes on, the
  //   lane keeps running, or it is killed before its own cleanup ends; why_new=a stopped lane would leave a rented machine up; seam=HeadStart.stop; no_claim=none
  test('a failing pregate stops a running lane, which gets time to clean up', () => {
    const s = setup({ gate: "await until('lane start'); throw new Error('red');", lane: `sh -c 'trap "sleep 1; echo handed back >> \\"$HS_LOG\\"; exit 1" TERM; i=0; while [ $i -lt 600 ]; do sleep 0.1; i=$((i+1)); done; echo outlived >> "$HS_LOG"'` });
    const r = s.run();
    expect(r.status).toBe(3);
    expect(lineOf(r.stdout, 'PREGATE')).toMatch(/^PREGATE: (tests )?fail/);
    expect(lineOf(r.stdout, 'STOP')).toMatch(/^STOP: pregate /);
    expect(lineOf(r.stdout, 'HEAD_START')).toBe('HEAD_START: tests stopped with the pregate');
    expect(s.order().at(-1)).toBe('handed back');
    expect(r.stdout.split('\n').some(l => l.startsWith('LANE: '))).toBe(false);
  });

  // Value: protects=a lane that already ended is reported beside the pregate's STOP, so both reds show at once; fails_when=its result is lost or replaces the STOP;
  //   why_new=before, a red lane showed only after the pregate was repaired; seam=HeadStart.stop; no_claim=none
  test('a failing pregate still reports a lane that had finished; a step time limit stops the lane too', () => {
    const s = setup({ gate: "await until('lane done'); await new Promise(r => setTimeout(r, 300)); throw new Error('red');", lane: 'echo "lane done" >> "$HS_LOG"; exit 1' });
    const r = s.run();
    expect(r.status).toBe(3);
    expect(lineOf(r.stdout, 'STOP')).toMatch(/^STOP: pregate /);
    expect(lineOf(r.stdout, 'HEAD_START')).toMatch(/^HEAD_START: beside the pregate, LANE: tests FAIL exit=1 tests_ran=unknown log=\/\S+\.log$/);
    const slow = setup({ gate: 'await new Promise(r => setTimeout(r, 30000));', lane: 'sleep 40; echo outlived >> "$HS_LOG"' });
    const t = slow.run('--step-timeout', '4');
    expect(t.status).toBe(3);
    expect(lineOf(t.stdout, 'PREGATE')).toContain('time limit hit');
    expect(lineOf(t.stdout, 'HEAD_START')).toBe('HEAD_START: tests stopped with the pregate');
    expect(slow.order()).not.toContain('outlived');
  });
});

describe('gstack-evidence run --settle', () => {
  const EVIDENCE = path.join(import.meta.dir, '..', 'bin', 'gstack-evidence');
  const scratch = () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gstack-settle-')));
    dirs.push(root);
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    gitIn(repo, 'init -q -b main'); fs.writeFileSync(path.join(repo, 'src.txt'), 'v1\n'); gitIn(repo, 'add src.txt'); gitIn(repo, 'commit -q -m init');
    const home = path.join(root, 'home');
    const rows = (): any[] => findFilesBySuffix(path.join(home, 'projects'), '-evidence.jsonl').flatMap(f => fs.readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l)));
    return { root, repo, rows, env: { ...process.env, GSTACK_HOME: home, GSTACK_STATE_ROOT: home }, settled: path.join(root, 'settled'), ran: path.join(root, 'ran') };
  };
  const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await Bun.sleep(50); expect(ok()).toBe(true); };
  const hasRow = (rows: () => any[]) => () => { try { return rows().length > 0; } catch { return false; } };

  // Value: protects=the closing fingerprint is taken at the caller's signal, an edit still there voids it, and the row's time is the command's own; fails_when=the row
  //   is written early, certifies a moved tree, or counts the wait as test time; why_new=the option is new; seam=gstack-evidence run; no_claim=none
  test('the record waits for the file, certifies only an unchanged tree, and times the command alone', async () => {
    for (const restore of [true, false]) {
      const s = scratch();
      const child = spawn(EVIDENCE, ['run', '--settle', s.settled, '--label', 'unit', '--', `sleep 0.5; printf ' 2 pass\\n 0 fail\\nRan 2 tests across 1 file. [1.00ms]\\n' >&2; touch '${s.ran}'`], { cwd: s.repo, env: s.env, stdio: 'ignore' });
      const closed = new Promise<number | null>(r => child.on('close', r));
      await Bun.sleep(100);
      await until(() => fs.existsSync(s.ran));
      fs.writeFileSync(path.join(s.repo, 'src.txt'), 'rewritten\n');
      await Bun.sleep(1500);
      expect(hasRow(s.rows)()).toBe(false);
      if (restore) fs.writeFileSync(path.join(s.repo, 'src.txt'), 'v1\n');
      fs.writeFileSync(s.settled, '');
      expect(await closed).toBe(0);
      const [row] = s.rows();
      expect(row.tests_ran).toBe(2);
      expect(row.duration_s).toBeLessThan(1.5);
      expect(typeof row.wtree).toBe(restore ? 'string' : 'undefined');
      expect(row.wtree_changed).toEqual(restore ? undefined : ['src.txt']);
    }
  });

  // Value: protects=a lane whose preflight was killed records its result and ends instead of waiting for a file nobody will write; fails_when=the process waits for
  //   ever; why_new=the option is new; seam=waitForSettle; no_claim=none
  test('a caller that died, during the command or after it, ends the wait; a missing path is usage', async () => {
    for (const during of [false, true]) {
      const s = scratch();
      const parent = spawn('sh', ['-c', `'${EVIDENCE}' run --settle '${s.settled}' --label unit -- "touch '${s.ran}'; sleep ${during ? 2 : 0}; touch '${s.ran}.end'" & wait`], { cwd: s.repo, env: s.env, stdio: 'ignore' });
      await until(() => fs.existsSync(during ? s.ran : `${s.ran}.end`));
      if (!during) await Bun.sleep(600);
      expect(hasRow(s.rows)()).toBe(false);
      expect(fs.existsSync(`${s.ran}.end`)).toBe(!during);
      parent.kill('SIGKILL');
      await until(hasRow(s.rows));
      expect(s.rows()[0].exit).toBe(0);
    }
    const s = scratch();
    for (const args of [['run', '--settle', '--label', 'x', '--', 'true'], ['run', '--label', 'x', '--settle', '--', 'true']]) {
      const r = spawnSync(EVIDENCE, args, { cwd: s.repo, env: s.env, encoding: 'utf8' });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('--settle needs a file path');
    }
  });
});
