import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runScriptSync } from '../lib/script-invocation';
import { gitArgvIn } from './helpers/scratch-repo';

const root = join(import.meta.dir, '..');
const policy = { auth_surfaces: ['src/access-control.ts'], routing: { passes: {
  upstream_specialists: false, upstream_structured: false, codex_challenge: false,
} } };

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'review-inline-'));
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  const env = { ...process.env, GSTACK_STATE_ROOT: join(dir, 'state'), GSTACK_PROJECT_SLUG: 'review-inline-fixture', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => {
    const result = gitArgvIn(repo, args, 10_000, env);
    expect(result.status, result.stderr?.toString()).toBe(0);
  };
  const run = (bin: string, ...args: string[]) => {
    const result = runScriptSync(join(root, 'bin', bin), args, { cwd: repo, env, encoding: 'utf8', timeout: 30_000 });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  git('init', '-qb', 'main');
  writeFileSync(join(repo, '.gstack-policy.json'), JSON.stringify(policy));
  git('add', '.gstack-policy.json');
  git('commit', '-qm', 'base policy');
  git('checkout', '-qb', 'diff');
  return {
    run,
    select: () => JSON.parse(run('gstack-review-precision', 'select', '--diff-base', 'main')),
    write(file: string) {
      const target = join(repo, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, 'export const enabled = true;\n');
    },
    commit() { git('add', '-A'); git('commit', '-qm', 'fixture diff'); },
    remove(file: string) { rmSync(join(repo, file)); },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('a single-pass review still plans and renders the strict packet with optional readers disabled', () => {
  const f = fixture();
  try {
    f.write('src/formatter.ts');
    f.commit();
    expect(f.select()).toMatchObject({ reviewMode: 'single-pass-inline', selected: [], requiredReaders: ['codex-structured'] });
    const manifest = f.run('gstack-diff-manifest', 'main', 'inline');
    const manifestPath = /^MANIFEST_PATH=(.*)$/m.exec(manifest)?.[1];
    expect(manifestPath).toBeTruthy();
    f.run('gstack-review-budget', 'plan', manifestPath!, '--cycle', '0');
    const plan = JSON.parse(f.run('gstack-review-plan', '--base', 'main', '--run-id', 'inline', '--cycle', '0', '--gate-tagged', '0', '--json'));
    expect(plan.dispatches).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'codex-structured', governor_floor: true }),
    ]));
    const packet = f.run('gstack-review-context', 'inline', 'main');
    const packetPath = /^PACKET_PATH=(.*)$/m.exec(packet)?.[1];
    expect(packetPath).toBeTruthy();
    const brief = readFileSync(packetPath!, 'utf8');
    expect(brief).toContain('codex-structured reviewer');
    expect(brief).toContain('READ-ONLY mode');
    expect(brief).toContain('VERDICT: NOT_REVIEWED');
  } finally {
    f.cleanup();
  }
});

test('small changes on protected surfaces stay on the multi-agent route', () => {
  const f = fixture();
  try {
    for (const file of ['src/auth/access.ts', 'docs/rls.md', 'src/billing/amount.ts', 'db/migrations/initial.sql', 'src/secrets/key.ts', 'src/access-control.ts']) {
      f.write(file);
      const selection = f.select();
      expect(selection, file).toMatchObject({ reviewMode: 'multi-agent', prodDiffLines: expect.any(Number), requiredReaders: [] });
      expect(selection.totalDiffLines, file).toBe(1);
      f.remove(file);
    }
  } finally {
    f.cleanup();
  }
});
