/** Codex model binding, fallback, worktree trust and surviving gate validation. */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, existsSync, chmodSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

const ROOT = join(import.meta.dir, '..');
const RESOLVE = join(ROOT, 'bin', 'gstack-codex-model');
const GATE_LOG = join(ROOT, 'bin', 'gstack-gate-log');
const dirs: string[] = [];
afterAll(() => dirs.forEach((x) => rmSync(x, { recursive: true, force: true })));

const STUB = `#!/usr/bin/env bash
echo "$*" >> "$STUB_LOG"
case " $* " in
  *" mcp list "*) echo '[{"name":"work tools","enabled":true}]'; exit 0 ;;
esac
case "$1" in
  --version) echo "codex-cli 0.149.0"; exit 0 ;;
  debug)
    case "\${STUB_CATALOG:-with}" in
      with) echo '{"models":[{"slug":"gpt-5.6-sol"},{"slug":"gpt-6-astra"}]}'; exit 0 ;;
      without) echo '{"models":[{"slug":"gpt-5.6-sol"}]}'; exit 0 ;;
      fail) echo "debug unavailable" >&2; exit 1 ;;
    esac ;;
  exec)
    case "\${STUB_MODE:-ok}" in
      ok) echo "OK"; exit 0 ;;
      newer)
        echo 'ERROR: {"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The '"'"'gpt-6-astra'"'"' model requires a newer version of Codex. Please upgrade to the latest app or CLI and try again."}}' >&2
        exit 1 ;;
      unsupported)
        echo 'ERROR: {"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The '"'"'gpt-6-astra'"'"' model is not supported when using Codex with a ChatGPT account."}}' >&2
        exit 1 ;;
      transient) echo "stream error: network unreachable" >&2; exit 7 ;;
    esac ;;
esac
exit 0
`;

function resolverEnv(extra: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'model-route-home-'));
  const codexHome = join(home, 'codex');
  const stubDir = join(home, 'stub');
  const cwd = join(home, 'work');
  dirs.push(home);
  mkdirSync(codexHome, { recursive: true });
  mkdirSync(stubDir, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(codexHome, 'auth.json'), '{"auth_mode":"chatgpt"}');
  writeFileSync(join(codexHome, 'config.toml'), 'model = "gpt-5.6-sol"\nmodel_reasoning_effort = "high"\n');
  writeFileSync(join(stubDir, 'codex'), STUB);
  chmodSync(join(stubDir, 'codex'), 0o755);
  const log = join(home, 'stub.log');
  const env = {
    ...process.env,
    HOME: home,
    CODEX_HOME: codexHome,
    GSTACK_HOME: join(home, 'gstack'),
    STUB_LOG: log,
    PATH: `${stubDir}:${process.env.PATH}`,
    ...extra,
  };
  return { env, cwd, log };
}
function resolve(env: NodeJS.ProcessEnv, cwd: string, args: string[]) {
  return spawnSync(RESOLVE, ['resolve', ...args], { cwd, env, encoding: 'utf8', timeout: 60_000 });
}
const parseQuoted = (out: string) =>
  Object.fromEntries(
    out
      .trim()
      .split('\n')
      .filter((l) => /^[A-Z_]+='/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 2, -1)]),
  );
const invocations = (log: string) => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);

describe('gstack-codex-model resolve', () => {
  test('available model: catalog lists it, one round trip confirms it, flags pin it, result cached', () => {
    const { env, cwd, log } = resolverEnv();
    const r = resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', 'medium', '--source', 'policy']);
    expect(r.status).toBe(0);
    const k = parseQuoted(r.stdout);
    expect(k).toMatchObject({
      CODEX_MODEL_REQUESTED: 'gpt-6-astra',
      CODEX_MODEL: 'gpt-6-astra',
      CODEX_MODEL_SOURCE: 'policy',
      CODEX_MODEL_SUBSTITUTED: 'false',
      CODEX_MODEL_SUBSTITUTION_REASON: 'none',
      CODEX_MODEL_EXEC_FLAGS: '--model gpt-6-astra',
      CODEX_MODEL_REVIEW_FLAGS: '-c model="gpt-6-astra" -c review_model="gpt-6-astra"',
      CODEX_EFFORT: 'medium',
    });
    const execCalls = invocations(log).filter((l) => l.startsWith('exec '));
    expect(execCalls).toHaveLength(1);
    expect(execCalls[0]).toContain('--model gpt-6-astra');
    expect(execCalls[0]).toContain('-s read-only');
    expect(execCalls[0]).toContain('features.apps=false');
    expect(execCalls[0]).toContain('features.plugins=false');
    expect(execCalls[0]).toContain('mcp_servers={"work tools"={enabled=false}}');
    // The reachability round trip pins its own effort LOW so it can never
    // inherit an ambient user-level xhigh/max/ultra (ship red-team 2026-09-04).
    expect(execCalls[0]).toContain('model_reasoning_effort="low"');
    // Cached: the second resolution makes NO further round trip.
    const again = resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', 'high', '--source', 'policy']);
    expect(parseQuoted(again.stdout).CODEX_MODEL).toBe('gpt-6-astra');
    expect(parseQuoted(again.stdout).CODEX_EFFORT).toBe('high');
    expect(invocations(log).filter((l) => l.startsWith('exec '))).toHaveLength(1);
  });

  test('a slug the client catalog does not know falls back to the default route WITHOUT a round trip, logged', () => {
    const { env, cwd, log } = resolverEnv({ STUB_CATALOG: 'without' });
    const r = resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', 'medium', '--source', 'policy']);
    expect(r.status).toBe(0);
    const k = parseQuoted(r.stdout);
    expect(k.CODEX_MODEL_REQUESTED).toBe('gpt-6-astra');
    expect(k.CODEX_MODEL).toBe('gpt-5.6-sol');
    expect(k.CODEX_MODEL_SOURCE).toBe('fallback');
    expect(k.CODEX_MODEL_SUBSTITUTED).toBe('true');
    expect(k.CODEX_MODEL_SUBSTITUTION_REASON).toMatch(/^model-unavailable:.*catalog/);
    expect(k.CODEX_MODEL_EXEC_FLAGS).toBe('');
    expect(k.CODEX_MODEL_REVIEW_FLAGS).toBe('');
    expect(r.stderr).toContain('keeping the default route (gpt-5.6-sol)');
    expect(invocations(log).filter((l) => l.startsWith('exec '))).toHaveLength(0);
  });

  test('a 400 "requires a newer version of Codex" falls back with the upgrade hint recorded', () => {
    const { env, cwd } = resolverEnv({ STUB_MODE: 'newer' });
    const k = parseQuoted(resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', 'high', '--source', 'policy']).stdout);
    expect(k.CODEX_MODEL).toBe('gpt-5.6-sol');
    expect(k.CODEX_MODEL_SUBSTITUTED).toBe('true');
    expect(k.CODEX_MODEL_SUBSTITUTION_REASON).toContain('requires a newer version of Codex');
    expect(k.CODEX_EFFORT).toBe('high');
  });

  test('an account that cannot use the model falls back too', () => {
    const { env, cwd } = resolverEnv({ STUB_MODE: 'unsupported' });
    const k = parseQuoted(resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', 'medium']).stdout);
    expect(k.CODEX_MODEL_SUBSTITUTED).toBe('true');
    expect(k.CODEX_MODEL_SUBSTITUTION_REASON).toContain('not supported');
  });

  test('inconclusive (transient) keeps the default route for THIS run and is never cached', () => {
    const { env, cwd, log } = resolverEnv({ STUB_MODE: 'transient' });
    const k = parseQuoted(resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', 'medium']).stdout);
    expect(k.CODEX_MODEL).toBe('gpt-5.6-sol');
    expect(k.CODEX_MODEL_SUBSTITUTED).toBe('true');
    expect(k.CODEX_MODEL_SUBSTITUTION_REASON).toMatch(/^probe-inconclusive:/);
    resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', 'medium']);
    expect(invocations(log).filter((l) => l.startsWith('exec '))).toHaveLength(2);
  });

  test('the default route probes and caches the configured model without adding model flags', () => {
    const { env, cwd, log } = resolverEnv();
    const k = parseQuoted(resolve(env, cwd, ['--model', '', '--effort', 'medium']).stdout);
    expect(k).toMatchObject({
      CODEX_MODEL_REQUESTED: 'default',
      CODEX_MODEL: 'gpt-5.6-sol',
      CODEX_MODEL_SOURCE: 'default',
      CODEX_MODEL_SUBSTITUTED: 'false',
      CODEX_MODEL_EXEC_FLAGS: '',
      CODEX_MODEL_REVIEW_FLAGS: '',
    });
    expect(invocations(log).filter(l => l.startsWith('debug models'))).toHaveLength(1);
    expect(invocations(log).filter(l => l.startsWith('exec '))).toHaveLength(1);
    expect(resolve(env, cwd, ['--effort', 'medium']).status).toBe(0);
    expect(invocations(log).filter(l => l.startsWith('exec '))).toHaveLength(1);
  });

  test.each(['without', 'newer', 'unsupported', 'transient'])('unavailable default stops with model/version, never substitutes (%s)', (fault) => {
    const { env, cwd, log } = resolverEnv(fault === 'without' ? { STUB_CATALOG: 'without' } : { STUB_MODE: fault });
    writeFileSync(join(env.CODEX_HOME!, 'config.toml'), 'model = "gpt-6-astra"\n');
    const r = resolve(env, cwd, ['--effort', 'medium']);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain("default model 'gpt-6-astra'");
    expect(r.stderr).toContain('codex --version: codex-cli 0.149.0');
    expect(r.stderr).toContain('No model substituted');
    if (fault === 'without') {
      expect(invocations(log).filter(l => l.startsWith('exec '))).toHaveLength(0);
      expect(resolve(env, cwd, ['--effort', 'medium']).status).toBe(1);
      expect(invocations(log).filter(l => l.startsWith('debug models'))).toHaveLength(1);
    }
  });

  test('trusted root-to-cwd config wins; top-level TOML only, with user fallback when untrusted', () => {
    const { env, cwd } = resolverEnv();
    const userConfig = join(env.CODEX_HOME!, 'config.toml');
    // A standalone Git fixture owns project trust and all config writes.
    expect(spawnSync('git', ['init', '-b', 'main'], { cwd, env, timeout: 30_000 }).status).toBe(0);
    const root = require('fs').realpathSync(cwd);
    writeFileSync(userConfig, `model = 'gpt-5.6-sol'\n[projects.${JSON.stringify(root)}]\ntrust_level = "trusted"\n`);
    mkdirSync(join(cwd, '.codex'));
    writeFileSync(join(cwd, '.codex/config.toml'), "model = 'gpt-6-astra' # literal TOML string\n");
    expect(parseQuoted(resolve(env, cwd, ['--effort', 'medium']).stdout).CODEX_MODEL).toBe('gpt-6-astra');
    const nested = join(cwd, 'nested');
    mkdirSync(join(nested, '.codex'), { recursive: true });
    writeFileSync(join(nested, '.codex/config.toml'), 'model = "gpt-5.6-sol"\n');
    expect(parseQuoted(resolve(env, nested, ['--effort', 'medium']).stdout).CODEX_MODEL).toBe('gpt-5.6-sol');
    writeFileSync(join(nested, '.codex/config.toml'), '[unrelated]\nmodel = "bogus-table-model"\n');
    expect(parseQuoted(resolve(env, nested, ['--effort', 'medium']).stdout).CODEX_MODEL).toBe('gpt-6-astra');
    writeFileSync(userConfig, `model = 'gpt-5.6-sol'\n[projects.${JSON.stringify(root)}]\ntrust_level = "untrusted"\n`);
    expect(parseQuoted(resolve(env, nested, ['--effort', 'medium']).stdout).CODEX_MODEL).toBe('gpt-5.6-sol');
  });

  test('a linked worktree takes the trust of its main checkout, as Codex does; a folder that only points there does not', () => {
    const { env, cwd } = resolverEnv();
    const { realpathSync } = require('fs');
    const identity = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
    const git = (at: string, ...args: string[]) =>
      expect(spawnSync('git', args, { cwd: at, env: { ...env, ...identity }, timeout: 30_000 }).status).toBe(0);
    const ownModel = 'model = "gpt-6-astra"\n';
    const parent = join(cwd, '..', 'checkouts'), linked = join(parent, 'linked');
    git(cwd, 'init', '-b', 'main');
    mkdirSync(join(cwd, '.codex'));
    writeFileSync(join(cwd, '.codex/config.toml'), ownModel);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-m', 'seed');
    git(cwd, 'worktree', 'add', '-b', 'side', linked);
    const trust = (dir: string, level: string) => `[projects.${JSON.stringify(realpathSync(dir))}]\ntrust_level = "${level}"\n`;
    const chosenIn = (dir: string, ...entries: string[]) => {
      writeFileSync(join(env.CODEX_HOME!, 'config.toml'), `model = "gpt-5.6-sol"\n${entries.join('')}`);
      return parseQuoted(resolve(env, dir, ['--effort', 'medium']).stdout).CODEX_MODEL;
    };
    expect(chosenIn(linked, trust(cwd, 'trusted'))).toBe('gpt-6-astra');
    expect(chosenIn(linked, trust(cwd, 'untrusted'))).toBe('gpt-5.6-sol');
    expect(chosenIn(linked, trust(cwd, 'trusted'), trust(linked, 'untrusted'))).toBe('gpt-5.6-sol');
    expect(chosenIn(linked)).toBe('gpt-5.6-sol');
    // An entry that sets no trust level decides nothing, so the main checkout's still counts.
    expect(chosenIn(linked, trust(cwd, 'trusted'), `[projects.${JSON.stringify(realpathSync(linked))}]\n`)).toBe('gpt-6-astra');

    // Its .git names the trusted project's worktree entry, which belongs to the other folder.
    const lookalike = join(parent, 'lookalike');
    mkdirSync(join(lookalike, '.codex'), { recursive: true });
    writeFileSync(join(lookalike, '.git'), readFileSync(join(linked, '.git')));
    writeFileSync(join(lookalike, '.codex/config.toml'), ownModel);
    expect(chosenIn(lookalike, trust(cwd, 'trusted'))).toBe('gpt-5.6-sol');

    // A bare repository has no main checkout, and Codex does not read the folder it sits in,
    const bare = join(parent, 'bare.git'), fromBare = join(parent, 'from-bare');
    git(cwd, 'clone', '-q', '--bare', cwd, bare);
    git(bare, 'worktree', 'add', '-b', 'bare-side', fromBare);
    expect(chosenIn(fromBare, trust(parent, 'trusted'))).toBe('gpt-5.6-sol');
    // unless it is named .git: then Codex 0.177 trusts its worktrees with that folder, so the lookup must too.
    const box = join(parent, 'box'), inBox = join(box, 'side');
    mkdirSync(box);
    git(cwd, 'clone', '-q', '--bare', cwd, join(box, '.git'));
    git(join(box, '.git'), 'worktree', 'add', '-b', 'box-side', inBox);
    expect(chosenIn(inBox, trust(box, 'trusted'))).toBe('gpt-6-astra');
  });

  test('missing configured default and missing auth stop without any access round trip', () => {
    const { env, cwd, log } = resolverEnv();
    writeFileSync(join(env.CODEX_HOME!, 'config.toml'), '[unrelated]\nmodel = "gpt-6-astra"\n');
    expect(resolve(env, cwd, ['--effort', 'medium']).stderr).toContain('no top-level model configured');
    writeFileSync(join(env.CODEX_HOME!, 'config.toml'), 'model = "gpt-5.6-sol"\n');
    require('fs').unlinkSync(join(env.CODEX_HOME!, 'auth.json'));
    const r = resolve({ ...env, CODEX_API_KEY: '', OPENAI_API_KEY: '' }, cwd, ['--effort', 'medium']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('no runnable, authenticated Codex CLI');
    expect(invocations(log).filter(l => l.startsWith('exec '))).toHaveLength(0);
  });

  test('effort above high is refused, never resolved automatically', () => {
    const { env, cwd } = resolverEnv();
    for (const effort of ['xhigh', 'max', 'ultra']) {
      const r = resolve(env, cwd, ['--model', 'gpt-6-astra', '--effort', effort]);
      expect(r.status, effort).toBe(1);
      expect(r.stderr).toContain('never selected automatically');
    }
    expect(resolve(env, cwd, ['--model', 'gpt-6;astra', '--effort', 'medium']).status).toBe(1);
    // A leading dash is argument injection into `codex --model`, not a slug
    // (ship security review 2026-09-04): refused here even though the planner
    // already anchors, because this bin is callable directly.
    for (const bad of ['-c', '--dangerously-bypass-approvals-and-sandbox', '.hidden', 'a'.repeat(65)]) {
      const r = resolve(env, cwd, ['--model', bad, '--effort', 'medium']);
      expect(r.status, bad).toBe(1);
      expect(r.stdout, bad).not.toContain('CODEX_MODEL_EXEC_FLAGS=\'--model');
    }
  });

  test('output is eval-safe shell, including the quoted review flag', () => {
    const { env, cwd } = resolverEnv();
    const r = spawnSync(
      'bash',
      ['-c', `eval "$(${RESOLVE} resolve --model gpt-6-astra --effort medium --source policy)"; printf '%s|%s|%s' "$CODEX_MODEL" "$CODEX_MODEL_EXEC_FLAGS" "$CODEX_MODEL_REVIEW_FLAGS"`],
      { cwd, env, encoding: 'utf8', timeout: 60_000 },
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('gpt-6-astra|--model gpt-6-astra|-c model="gpt-6-astra" -c review_model="gpt-6-astra"');
  });
});

// ─── gstack-gate-log: Astra records and the max ceiling ─────────────────────

describe('gstack-gate-log model rules', () => {
  function gateLog(input: string) {
    const state = mkdtempSync(join(tmpdir(), 'model-route-gates-'));
    dirs.push(state);
    return spawnSync(GATE_LOG, [input], {
      cwd: ROOT,
      env: { ...process.env, GSTACK_HOME: state },
      encoding: 'utf8',
      timeout: 30_000,
    });
  }
  const base = { record_type: 'gate', gate: 'codex-structured', run_id: 'r-1', trigger: 'review-plan' };

  test('effort max is refused without a reasoned user override (same rule as xhigh/ultra)', () => {
    const r = gateLog(JSON.stringify({ ...base, effort: 'max', effort_source: 'routed' }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('requires effort_source "user-override"');
    const ok = gateLog(JSON.stringify({ ...base, effort: 'max', effort_source: 'user-override', effort_reason: 'founder override' }));
    expect(ok.status).toBe(0);
  });

  test.each(['gpt-6.2-astra', 'openai/gpt-6.2-astra', 'openai/gpt-6-astra'])('%s requires model_reason on a worker gate', (model) => {
    const worker = { ...base, gate: 'worker:implement', model, effort: 'medium', effort_source: 'lead-assigned' };
    const refused = gateLog(JSON.stringify(worker));
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('requires a non-empty model_reason');
    expect(gateLog(JSON.stringify({ ...worker, model_reason: 'interacting contracts' })).status).toBe(0);
  });

  test('a Lead-assigned Astra worker or reviewer is refused without model_reason and accepted with one', () => {
    const worker = { ...base, gate: 'worker:implement', model: 'gpt-6-astra', effort: 'medium', effort_source: 'lead-assigned' };
    const refused = gateLog(JSON.stringify(worker));
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('requires a non-empty model_reason');
    expect(gateLog(JSON.stringify({ ...worker, model_reason: '   ' })).status).toBe(1);
    const accepted = gateLog(
      JSON.stringify({ ...worker, effort: 'high', model_reason: 'interacting lock + paint-plan contracts; Sol medium failed the state-transition proof twice' }),
    );
    expect(accepted.status).toBe(0);
  });

});
