/** The base branch opts in, and the pull request's land-check comments prove who read it. */
import { fileURLToPath } from 'node:url';
import { git } from '../crew/lib/ship-queue-gate';
import { bunIsolationArgs } from './bun-isolation';
import { classifyScopePaths, formatScopeOutput } from './diff-scope';
import { Commits, type Answer } from './land-check';
import { CannotCheck, namesSomeone, type Entry, type Look } from './pr-findings';
import { gitRead, matchAny } from './review-policy';
import type { QueueContext } from './ship-queue';
import { spawnSync } from './spawn-sync';

const POLICY = '.gstack-policy.json';
const SHA = /^[a-f0-9]{40,64}$/;
const MODEL = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const CODEX_NAME = /^(?:(?:openai\/)?(?:gpt|codex)-[a-z0-9._-]+|codex [a-z0-9][a-z0-9._-]{0,63})$/i;
type ObjectData = Record<string, unknown>;
type BasePolicy = { commit: string; routing: ObjectData; fields: ObjectData };

const object = (value: unknown): value is ObjectData => value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === 'string' && !!v);
const person = (value: string) => value.toLowerCase().replace(/^[\s@`'"*_]+|[\s`'"*_]+$/g, '');

function readGit(repo: string, args: string[], what: string): string {
  try { return gitRead(repo, args).replace(/\n$/, ''); }
  catch { throw new CannotCheck(`cannot read ${what}`); }
}

function readBase(repo: string, ref: string): BasePolicy | null {
  const commit = SHA.test(ref) ? ref : readGit(repo, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], ref);
  const tree = readGit(repo, ['ls-tree', '--full-tree', commit, '--', POLICY], `${POLICY} on ${ref}`);
  if (!tree) return null;
  if (!/^100(?:644|755) blob /.test(tree)) throw new CannotCheck(`cannot read ${POLICY} on ${ref}: expected a file`);
  const source = readGit(repo, ['show', `${commit}:${POLICY}`], `${POLICY} on ${ref}`);
  let fields: unknown;
  try { fields = JSON.parse(source); } catch { throw new CannotCheck(`cannot parse ${POLICY} on ${ref}`); }
  return object(fields) && object(fields.routing) ? { commit, routing: fields.routing, fields } : null;
}

function reviewRoute(policy: BasePolicy, tier: string) {
  const models = policy.routing.models;
  const routes = object(models) ? models['codex-structured'] : undefined;
  const entry = object(routes) ? routes[tier] : undefined;
  if ((models !== undefined && !object(models)) || (routes !== undefined && !object(routes)) ||
      (entry !== undefined && !object(entry))) throw new CannotCheck(`invalid Codex route in ${POLICY} for tier ${tier}`);
  const model = entry?.model ?? '';
  const effort = entry?.effort ?? 'medium';
  if (typeof model !== 'string' || (model && !MODEL.test(model)) ||
      (effort !== 'low' && effort !== 'medium' && effort !== 'high')) {
    throw new CannotCheck(`invalid Codex model or effort in ${POLICY} for tier ${tier}; use low, medium or high`);
  }
  return { model, effort };
}

function tierOf(repo: string, policy: BasePolicy, from: string, to: string): string {
  const common = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '-z'];
  const names = readGit(repo, [...common, '--name-only', from, to, '--'], 'the changed paths');
  const stat = readGit(repo, [...common, '--numstat', from, to, '--'], 'the size of the change');
  try {
    for (const field of ['auth_surfaces', 'd_surfaces', 'd_surface_exceptions', 'c_surfaces', 'env_surfaces', 'load_bearing_docs']) {
      if (policy.fields[field] !== undefined && !strings(policy.fields[field])) return 'D';
    }
    for (const tier of ['A', 'B', 'C', 'D']) reviewRoute(policy, tier);
    const { stdout, exitCode } = formatScopeOutput(classifyScopePaths(names.split('\0').filter(Boolean)));
    const classifier = fileURLToPath(new URL('../bin/gstack-diff-manifest.ts', import.meta.url));
    const result = spawnSync(process.execPath, [...bunIsolationArgs(), classifier], {
      cwd: repo, input: stat, encoding: 'utf8', timeout: 30_000,
      env: {
        ...process.env, GDM_SCOPE_EXIT: String(exitCode), GDM_SCOPE_OUTPUT: stdout,
        GDM_POLICY_COMMIT: policy.commit, GDM_POLICY_PATH: POLICY,
      },
    });
    return result.status === 0 ? /^RISK_TIER=([ABCD])$/m.exec(result.stdout)?.[1] ?? 'D' : 'D';
  } catch {
    return 'D';
  }
}

function protectedFix(files: string[], policy: BasePolicy): boolean {
  const auth = policy.fields.auth_surfaces ?? [], risky = policy.fields.d_surfaces ?? [];
  return !strings(auth) || !strings(risky) || classifyScopePaths(files).flags.migrations ||
    files.some(file => file === POLICY || matchAny(file, [...auth, ...risky]));
}

/** Whether what changed between two commits must be read as part of the whole change, not on its own. */
function needsWholeRead(commits: Commits, from: string, to: string, policy: BasePolicy, read = commits.base(from)): boolean {
  const files = commits.changedSince(from, to, true, read), base = commits.base(to);
  // Where the base changed the same file, the merge can have dropped the base's lines, and no diff of the two commits shows that.
  const fromBase = new Set(read === base ? [] : commits.names(read, base));
  return protectedFix(files, policy) || files.some(file => fromBase.has(file));
}

/** Whether Codex read the change as it stands at `pin`: all of it, or an earlier commit and then each safe fix. A look
 *  counts wherever the pull request's own change is the one it read, so taking in the base undoes nothing. */
function codexCovers(commits: Commits, looks: readonly Look[], pin: string, policy: BasePolicy): boolean {
  // Each commit once, as in the land check's own covering(): following every chain doubles the work with each repeated look.
  const at = new Map<string, Look[]>();
  for (const next = [pin]; next.length;) {
    const sha = next.pop()!;
    if (at.has(sha)) continue;
    const here = looks.filter(look => commits.changedSince(look.commit, sha, true, look.base).length === 0 &&
      (!look.since || !needsWholeRead(commits, look.since, look.commit, policy)));
    at.set(sha, here);
    next.push(...here.flatMap(look => look.since ?? []));
  }
  const read = new Set<string>();
  for (let before = -1; before !== read.size;) {
    before = read.size;
    for (const [sha, here] of at) if (here.some(look => !look.since || read.has(look.since))) read.add(sha);
  }
  return read.has(pin);
}

export function governedReaders(
  ctx: QueueContext, commits: Commits, entries: readonly Entry[], pin: string, author: string, harm: string | undefined, upstream: Answer,
): Answer {
  if (!upstream.ok) return upstream;
  const ref = ctx.base.split('/').map(encodeURIComponent).join('/');
  const result = ctx.gh(['api', `repos/{owner}/{repo}/git/ref/heads/${ref}`]);
  let tip = '';
  try { tip = result.ok ? String(JSON.parse(result.out).object?.sha ?? '') : ''; } catch {}
  if (!SHA.test(tip)) throw new CannotCheck(`cannot read the base branch ${ctx.base} for ${POLICY}`);
  const policy = readBase(ctx.repoRoot, commits.need(tip));
  if (!policy) return upstream;
  const from = commits.base(pin);
  const tier = tierOf(ctx.repoRoot, policy, from, pin);
  const finished = entries.filter((entry): entry is Look =>
    entry.k === 'look' && entry.finished && !!entry.base && namesSomeone(entry.by) && person(entry.by) !== person(author));
  const codex = finished.filter(look => !look.attack && CODEX_NAME.test(look.by.trim()));
  const attack = finished.filter(look => look.attack === true && !look.since && !CODEX_NAME.test(look.by.trim()));
  const wholeAtPin = (look: Look) => look.commit === pin && !look.since && !commits.changedSince(pin, pin, true, look.base).length;
  // Reads of this very commit come first, so an old one nobody can fetch any more takes nothing away.
  const byCodex = codex.some(wholeAtPin) || codexCovers(commits, codex, pin, policy);
  const needAttack = tier === 'D' || !!harm;
  // The attack read lasts as long as nothing it looked at on a protected surface has changed; Codex read the rest.
  const attacked = !needAttack || attack.some(wholeAtPin) ||
    attack.some(look => !needsWholeRead(commits, look.commit, pin, policy, look.base));
  const missing = !byCodex ? 'a finished Codex look' : !attacked ? 'a finished attack look' : '';
  const lines = [...upstream.lines, missing ? `governed readers: no, missing ${missing} (tier ${tier})` : `governed readers: yes (tier ${tier})`];
  return missing ? { ok: false, lines, reason: `this commit needs ${missing}`, fix: 'follow ship/sections/governed.md and record the look on the pull request' } : { ...upstream, lines };
}

function main([base, flag, head, sinceFlag, since, ...rest]: string[]): void {
  if (!base || flag !== '--head' || !head || !SHA.test(head) || rest.length ||
      (sinceFlag !== undefined && (sinceFlag !== '--since' || !since || !SHA.test(since)))) {
    throw new Error('usage: gstack-diff-manifest <base ref> --head <sha> [--since <sha>]');
  }
  const top = git(process.cwd(), ['rev-parse', '--show-toplevel']);
  const repo = top.ok && top.out ? top.out : process.cwd();
  const ref = base.startsWith('refs/') ? base : `refs/remotes/origin/${base.replace(/^origin\//, '')}`;
  const policy = readBase(repo, ref);
  if (!policy) { console.log('GOVERNED=no'); return; }
  const mergeBase = git(repo, ['merge-base', policy.commit, head]);
  const tier = mergeBase.ok ? tierOf(repo, policy, mergeBase.out, head) : 'D';
  console.log(`GOVERNED=yes\nRISK_TIER=${tier}`);
  const route = reviewRoute(policy, tier);
  console.log(`CODEX_ROUTE_MODEL=${route.model}\nCODEX_ROUTE_EFFORT=${route.effort}`);
  if (since) console.log(`READ_WHOLE=${rereadOf(repo, base, policy, since, head)}`);
}

/** What a fix asks of the readers: `none` when the change only took in the base, `yes` when it touches a protected surface. */
function rereadOf(repo: string, base: string, policy: BasePolicy, since: string, head: string): 'none' | 'no' | 'yes' {
  // The same comparison the land check makes, with the merge base read here instead of from GitHub.
  const commits = new Commits({ repoRoot: repo, base, gh: args => {
    const found = git(repo, ['merge-base', policy.commit, /\.\.\.([0-9a-f]+)/.exec(args[1] ?? '')?.[1] ?? '']);
    return { ok: found.ok, out: JSON.stringify({ merge_base_commit: { sha: found.out } }), err: found.err };
  } });
  try {
    if (!commits.changedSince(since, head, true, commits.base(since)).length) return 'none';
    return needsWholeRead(commits, since, head, policy) ? 'yes' : 'no';
  } catch (error) {
    if (error instanceof CannotCheck) return 'yes';
    throw error;
  }
}

if (import.meta.main) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
