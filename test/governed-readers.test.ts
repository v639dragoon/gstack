import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { openQuestions, type PullRequest } from '../lib/land-check';
import { parseReply, renderEntry, type Look } from '../lib/pr-findings';
import { ALL_HOST_NAMES } from '../hosts/index';
import { runGeneration } from '../scripts/gen-skill-docs';
import type { Gh } from '../lib/ship-queue';

// Each case runs dozens of git commands, and a loaded machine takes over the five-second default.
setDefaultTimeout(60_000);

const dirs: string[] = [];
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'gstack-governed-test-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const policy = JSON.stringify({
  version: 1, routing: {}, auth_surfaces: ['auth/**'], d_surfaces: ['billing/**', '.gstack-policy.json'],
});
const undo = 'This can be undone by reverting.';
const codex = 'openai/gpt-6.3-astra';

function repo(basePolicy: string | null = policy) {
  const cwd = scratch();
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=example', '-c', 'user.email=example@example.test', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', ...args,
  ], { cwd, encoding: 'utf8', timeout: 30_000, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();
  const put = (name: string, value: string) => {
    const file = join(cwd, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  };
  const commit = (name: string) => {
    git('add', '-A');
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  put('docs/intro.md', 'Intro\n');
  if (basePolicy !== null) put('.gstack-policy.json', basePolicy);
  const base = commit('base');
  let publishedBase = base;
  git('update-ref', 'refs/remotes/origin/main', base);
  git('checkout', '-qb', 'change');
  const change = (file: string, value = 'export const example = 1;\n') => {
    put(file, value);
    return commit(file);
  };
  const check = (head: string, looks: Look[] = [], body = undo) => {
    const info: PullRequest = { state: 'OPEN', headRefOid: head, headRefName: 'change', baseRefName: 'main', body, author: { login: 'writer' } };
    const gh: Gh = ([cmd, endpoint]) => {
      if (endpoint === 'graphql') return { ok: true, out: JSON.stringify({ data: { repository: { pullRequest: { comments: {
        totalCount: looks.length, pageInfo: { hasNextPage: false },
        nodes: looks.map((look, index) => ({ fullDatabaseId: String(index), author: { login: 'writer' }, body: renderEntry(look, '') })),
      } } } } }) };
      const compared = /\/compare\/main\.\.\.([0-9a-f]+)/.exec(endpoint ?? '')?.[1];
      if (cmd === 'api' && compared) return { ok: true, out: JSON.stringify({ merge_base_commit: { sha: git('merge-base', publishedBase, compared) } }) };
      if (cmd === 'api' && endpoint?.endsWith('/git/ref/heads/main')) return { ok: true, out: JSON.stringify({ object: { sha: publishedBase } }) };
      if (cmd === 'api' && endpoint?.endsWith('/permission')) return { ok: true, out: '{"permission":"write"}' };
      throw new Error(`Unexpected GitHub call ${cmd} ${endpoint}`);
    };
    return openQuestions({ repoRoot: cwd, base: 'main', gh }, '1', head, info);
  };
  const look = (commit: string, opts: { since?: string; attack?: true; unfinished?: true; by?: string } = {}) => ({
    ...parseReply(`${opts.attack ? 'SECURITY_QUESTION: answered\n' : ''}${opts.unfinished ? '' : 'END | serious: 0\n'}`,
      opts.by ?? (opts.attack ? 'claude-sonnet' : codex), commit, opts),
    base: git('merge-base', publishedBase, commit),
  });
  /** The base moves on by one commit, and the change takes it in. */
  const takeInBase = (file: string, value = 'export const fromMain = 1;\n') => {
    git('checkout', '-q', 'main');
    publishedBase = change(file, value);
    git('update-ref', 'refs/remotes/origin/main', publishedBase);
    git('checkout', '-q', 'change');
    git('merge', '-q', '--no-edit', 'main');
    return git('rev-parse', 'HEAD');
  };
  return { cwd, base, check, change, commit, look, put, git, takeInBase, publishBase(sha: string) { publishedBase = sha; } };
}

const manifest = (cwd: string, ...args: string[]) => spawnSync(
  'bash', [join(import.meta.dir, '../bin/gstack-diff-manifest'), 'main', ...args],
  { cwd, encoding: 'utf8', timeout: 15_000, env: { ...process.env, GSTACK_HOME: cwd } },
);

test('governed rule applies even to docs, and a cut-off or different model does not count', () => {
  const fx = repo();
  const head = fx.change('docs/intro.md', 'Revised intro\n');
  expect(fx.check(head).ok).toBe(false);
  expect(fx.check(head, [fx.look(head, { unfinished: true })]).ok).toBe(false);
  expect(fx.check(head, [fx.look(head, { by: 'claude-sonnet' })]).ok).toBe(false);
  expect(fx.check(head, [fx.look(head)]).ok).toBe(true);
});

test('a full Codex look covers tier C, while an older look cannot cover a new head', () => {
  const fx = repo();
  const old = fx.change('lib/example.ts');
  const pin = fx.change('docs/intro.md', 'Revised intro\n');
  expect(fx.check(old, [fx.look(old)]).ok).toBe(true);
  expect(fx.check(pin, [fx.look(old)]).ok).toBe(false);
  expect(fx.check(pin, [fx.look(pin)]).ok).toBe(true);
});

test('tier D, lasting harm and a classifier error each require a finished attack look', () => {
  const fx = repo();
  const c = fx.change('lib/example.ts');
  const d = fx.change('billing/example.ts');
  const harm = "Can't be undone: an invoice is sent.";
  expect(fx.check(c, [fx.look(c)], harm).ok).toBe(false);
  expect(fx.check(c, [fx.look(c), fx.look(c, { attack: true })], harm).ok).toBe(true);
  expect(fx.check(d, [fx.look(d)]).ok).toBe(false);
  expect(fx.check(d, [fx.look(d), fx.look(d, { attack: true, unfinished: true })]).ok).toBe(false);
  expect(fx.check(d, [fx.look(d), fx.look(d, { attack: true })]).ok).toBe(true);
  const unknown = repo();
  const head = unknown.change('example.unknown-extension');
  expect(unknown.check(head, [unknown.look(head)]).ok).toBe(false);
  expect(unknown.check(head, [unknown.look(head), unknown.look(head, { attack: true })]).ok).toBe(true);
});

test('a Codex delta needs a prior Codex read and carries a full attack look through a safe fix', () => {
  const fx = repo();
  const old = fx.change('billing/example.ts');
  const head = fx.change('lib/example.ts');
  const attack = fx.look(old, { attack: true });
  const delta = fx.look(head, { since: old });
  expect(fx.check(head, [attack, delta]).ok).toBe(false);
  expect(fx.check(head, [fx.look(old), attack, delta]).ok).toBe(true);
});

test('a fix on a policy surface requires both full looks again', () => {
  const fx = repo();
  const old = fx.change('billing/example.ts');
  const head = fx.change('auth/example.ts');
  const oldLooks = [fx.look(old), fx.look(old, { attack: true })];
  const fullAttack = fx.look(head, { attack: true });
  expect(fx.check(head, [...oldLooks, fx.look(head, { since: old }), fullAttack]).ok).toBe(false);
  expect(fx.check(head, [...oldLooks, fx.look(head)]).ok).toBe(false);
  expect(fx.check(head, [...oldLooks, fx.look(head), fullAttack]).ok).toBe(true);
});

test('taking in the base keeps the reads of a change that stayed the same', () => {
  const fx = repo();
  const old = fx.change('billing/example.ts');
  const looks = [fx.look(old), fx.look(old, { attack: true })];
  const merged = fx.takeInBase('auth/from-main.ts');
  expect(fx.check(merged, looks).ok).toBe(true);
  expect(fx.check(merged, looks.slice(0, 1)).ok).toBe(false);
  expect(manifest(fx.cwd, '--head', merged, '--since', old).stdout).toContain('READ_WHOLE=none');
});

test('a fix after taking in the base needs only its own read, whatever the base brought', () => {
  const fx = repo();
  const old = fx.change('lib/example.ts');
  const looks = [fx.look(old)];
  fx.takeInBase('auth/from-main.ts');
  const fixed = fx.change('lib/example.ts', 'export const example = 2;\n');
  expect(fx.check(fixed, looks).ok).toBe(false);
  expect(manifest(fx.cwd, '--head', fixed, '--since', old).stdout).toContain('READ_WHOLE=no\n');
  expect(fx.check(fixed, [...looks, fx.look(fixed, { since: old })]).ok).toBe(true);
  const risky = fx.change('auth/example.ts');
  expect(manifest(fx.cwd, '--head', risky, '--since', old).stdout).toContain('READ_WHOLE=yes');
  expect(fx.check(risky, [...looks, fx.look(risky, { since: old }), fx.look(risky, { attack: true })]).ok).toBe(false);
});

test('a conflict settled by hand while taking in the base is a change nobody has read', () => {
  const fx = repo();
  const old = fx.change('docs/intro.md', 'Intro by the change\n');
  fx.git('checkout', '-q', 'main');
  const moved = fx.change('docs/intro.md', 'Intro by main\n');
  fx.publishBase(moved);
  fx.git('update-ref', 'refs/remotes/origin/main', moved);
  fx.git('checkout', '-q', 'change');
  expect(() => fx.git('merge', '-q', '--no-edit', 'main')).toThrow();
  const settled = fx.change('docs/intro.md', 'Intro by both\n');
  expect(fx.check(settled, [fx.look(old)]).ok).toBe(false);
  // The follow-up never shows what the merge dropped from main.
  expect(manifest(fx.cwd, '--head', settled, '--since', old).stdout).toContain('READ_WHOLE=yes');
  expect(fx.check(settled, [fx.look(old), fx.look(settled, { since: old })]).ok).toBe(false);
  expect(fx.check(settled, [fx.look(old), fx.look(settled)]).ok).toBe(true);
});

test('a read made before part of the branch reached the base does not cover what that turned into a deletion', () => {
  const fx = repo();
  const landed = fx.change('billing/example.ts');
  rmSync(join(fx.cwd, 'billing/example.ts'));
  const head = fx.change('lib/example.ts');
  const before = [fx.look(head), fx.look(head, { attack: true })];
  expect(fx.check(head, before).ok).toBe(true);
  fx.publishBase(landed);
  expect(fx.check(head, before).ok).toBe(false);
  expect(fx.check(head, [...before, fx.look(head), fx.look(head, { attack: true })]).ok).toBe(true);
});

test('a file of the base that the change drops while taking it in is never settled by a follow-up read', () => {
  const fx = repo();
  const old = fx.change('lib/example.ts');
  fx.takeInBase('lib/from-main.ts');
  rmSync(join(fx.cwd, 'lib/from-main.ts'));
  const head = fx.change('lib/fix.ts');
  expect(manifest(fx.cwd, '--head', head, '--since', old).stdout).toContain('READ_WHOLE=yes');
  expect(fx.check(head, [fx.look(old), fx.look(head, { since: old })]).ok).toBe(false);
  expect(fx.check(head, [fx.look(old), fx.look(head)]).ok).toBe(true);
});

test('the attack read carries through a safe fix however Codex read that fix', () => {
  const fx = repo();
  const old = fx.change('billing/example.ts');
  const head = fx.change('lib/example.ts');
  expect(fx.check(head, [fx.look(old), fx.look(old, { attack: true }), fx.look(head)]).ok).toBe(true);
  const risky = fx.change('billing/example.ts', 'export const example = 2;\n');
  expect(fx.check(risky, [fx.look(old), fx.look(old, { attack: true }), fx.look(risky)]).ok).toBe(false);
});

test('an old read recorded late, or one nobody can fetch any more, takes nothing away', () => {
  const fx = repo();
  const old = fx.change('lib/example.ts');
  const fixed = fx.change('billing/example.ts');
  const pin = fx.change('lib/example.ts', 'export const example = 2;\n');
  const reads = [fx.look(fixed), fx.look(fixed, { attack: true }), fx.look(pin, { since: fixed })];
  expect(fx.check(pin, reads).ok).toBe(true);
  expect(fx.check(pin, [...reads, fx.look(old)]).ok).toBe(true);
  const gone = { ...fx.look(old), commit: 'b'.repeat(40) };
  expect(fx.check(pin, [gone, fx.look(pin), fx.look(pin, { attack: true })]).ok).toBe(true);
  expect(fx.check(pin, [gone]).ok).toBe(false);
});

test('reads recorded twice do not multiply the work', () => {
  const fx = repo();
  let last = fx.change('lib/example.ts');
  const looks = [fx.look(last)];
  for (let round = 2; round < 21; round++) {
    const next = fx.change('lib/example.ts', `export const example = ${round};\n`);
    looks.push(fx.look(next, { since: last }), fx.look(next, { since: last }));
    last = next;
  }
  const started = performance.now();
  expect(fx.check(last, looks).ok).toBe(true);
  expect(performance.now() - started).toBeLessThan(20_000);
});

test('a migration fix is read whole even when the policy does not list migrations', () => {
  const fx = repo();
  const old = fx.change('db/migrate/001_example.sql', 'select 1;\n');
  const head = fx.change('db/migrate/001_example.sql', 'select 2;\n');
  expect(manifest(fx.cwd, '--head', head, '--since', old).stdout).toContain('READ_WHOLE=yes');
  expect(fx.check(head, [fx.look(old), fx.look(old, { attack: true }), fx.look(head, { since: old })]).ok).toBe(false);
});

test('the classifier sees every path from a folder inside a checkout with relative diffs', () => {
  const fx = repo();
  fx.change('lib/example.ts');
  const head = fx.change('billing/example.ts');
  fx.git('config', 'diff.relative', 'true');
  expect(manifest(join(fx.cwd, 'lib'), '--head', head).stdout).toContain('RISK_TIER=D');
});

test('the pinned classifier takes route and reread scope from the base while the worktree changes', () => {
  const fx = repo(JSON.stringify({
    ...JSON.parse(policy),
    routing: { models: { 'codex-structured': { D: { model: 'gpt-6.3-astra', effort: 'high' } } } },
  }));
  const old = fx.change('lib/example.ts');
  const head = fx.change('billing/example.ts');
  fx.put('.gstack-policy.json', '{}');
  const result = manifest(fx.cwd, '--head', head, '--since', old);
  expect(result.status).toBe(0);
  expect(result.stdout.trim().split('\n')).toEqual([
    'GOVERNED=yes', 'RISK_TIER=D', 'CODEX_ROUTE_MODEL=gpt-6.3-astra',
    'CODEX_ROUTE_EFFORT=high', 'READ_WHOLE=yes',
  ]);
  expect(manifest(fx.cwd, '--head', old).stdout).toContain('CODEX_ROUTE_EFFORT=medium');
  const codexHome = join(fx.cwd, 'codex-home');
  fx.put('codex-home/config.toml', `model = "gpt-user"\n[projects.${JSON.stringify(realpathSync(fx.cwd))}]\ntrust_level = "trusted"\n`);
  fx.put('.codex/config.toml', 'model = "gpt-project"\n');
  const selection = spawnSync('bash', [
    join(import.meta.dir, '../bin/gstack-codex-model'), 'resolve', '--model', '', '--effort', 'medium', '--selection-only',
  ], { cwd: fx.cwd, encoding: 'utf8', timeout: 15_000, env: { ...process.env, CODEX_HOME: codexHome } });
  expect(selection.status).toBe(0);
  expect(selection.stdout).toContain("CODEX_MODEL='gpt-project'");
});

test('the pinned classifier reports D and refuses a forbidden Codex effort', () => {
  const fx = repo(JSON.stringify({ routing: { models: { 'codex-structured': { D: { effort: 'xhigh' } } } } }));
  const head = fx.change('lib/example.ts');
  const result = manifest(fx.cwd, '--head', head);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('RISK_TIER=D');
  expect(result.stderr).toContain('use low, medium or high');
});

test('the base controls opt-in, and an unreadable base policy fails closed', () => {
  const bad = repo('{broken');
  const head = bad.change('lib/example.ts');
  expect(bad.check(head).ok).toBe(false);
  expect(bad.check(head).reason).toContain('.gstack-policy.json');

  const fx = repo();
  rmSync(join(fx.cwd, '.gstack-policy.json'));
  const removed = fx.commit('remove policy from PR');
  expect(fx.check(removed).ok).toBe(false);
  expect(fx.check(removed, [fx.look(removed)]).ok).toBe(false);
  expect(fx.check(removed, [fx.look(removed), fx.look(removed, { attack: true })]).ok).toBe(true);
});

test('without base routing the upstream answer is identical even if the PR adds routing', () => {
  const expected = { ok: true, lines: ['open findings: none', 'second look: not needed, can be undone by reverting.'] };
  for (const base of [null, '{}']) {
    const fx = repo(base);
    const head = fx.change('.gstack-policy.json', policy);
    expect(fx.check(head)).toEqual(expected);
  }
});

test('a stale origin tracking ref cannot hide a newer base policy', () => {
  const fx = repo(null);
  const head = fx.change('lib/example.ts');
  fx.git('checkout', 'main');
  const base = fx.change('.gstack-policy.json', policy);
  fx.publishBase(base);
  expect(fx.check(head).ok).toBe(false);
  expect(fx.check(head, [fx.look(head)]).ok).toBe(true);
});

test('every host renders a single ship pointer and a governed section with the Sonnet reader', async () => {
  const outputRoot = scratch();
  const result = await runGeneration({ host: 'all', outputRoot, contentLinkRoot: null });
  expect(result.exitCode).toBe(0);
  const files = result.artifacts.filter(a => a.kind === 'section' && a.relativePath.endsWith('/governed.md'));
  expect(files.map(a => a.host).sort()).toEqual([...ALL_HOST_NAMES].sort());
  for (const file of files) {
    const skill = readFileSync(join(outputRoot, dirname(dirname(file.relativePath)), 'SKILL.md'), 'utf8');
    expect(skill.split('\n').filter(line => line.includes('/governed.md'))).toHaveLength(1);
    expect(skill.indexOf('/governed.md')).toBeLessThan(skill.indexOf('/apple-release.md'));
    expect(skill.indexOf('/governed.md')).toBeLessThan(skill.indexOf('## Get ready'));
    const section = readFileSync(join(outputRoot, file.relativePath), 'utf8');
    expect(section.indexOf('changelog and TODOS fragments')).toBeGreaterThan(-1);
    expect(section.indexOf('changelog and TODOS fragments')).toBeLessThan(section.indexOf('gstack-post pr-create --draft'));
    expect(section.indexOf('gstack-post pr-create --draft')).toBeLessThan(section.indexOf('gstack-land-check brief'));
    expect(section.indexOf('gstack-land-check record')).toBeLessThan(section.indexOf('gh pr ready'));
    expect(section).toContain('model: "sonnet"');
    expect(section).toContain('gstack-codex-probe run-with-timeout --effort <effort> --request-effort <effort>');
    expect(section).toContain('--since');
    expect(section).toContain('fresh Codex read');
    expect(section).toContain('failing test');
    expect(section).toMatch(/a finding still blocks, take one extra round on your own, then ask the person before a second one/);
    expect(section).toMatch(/data safety or a data migration is\s+> always serious, however small it looks/);
    expect(section).toMatch(/access, data safety or a data migration minor, it\s+still blocks/);
    expect(section).toContain('Only the person\'s own word "Merge"');
  }
}, 120_000);
