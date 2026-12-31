/** Read the project's optional review policy, and match its paths. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from './spawn-sync';

export function readPolicy(repo: string): any {
  try { return JSON.parse(readFileSync(join(repo, '.gstack-policy.json'), 'utf8')); }
  catch { return {}; }
}

export const globToRe = (g: string) => new RegExp('^' + g
  .replace(/[.+^${}()|[\]\\]/g, '\\$&')
  .replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0000')
  .replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  .replace(/\u0001/g, '(.*/)?').replace(/\u0000/g, '.*') + '$');
export const matchAny = (p: string, gs: string[]) => gs.some(g => globToRe(g).test(p));

export function gitRead(repo: string, args: string[]) {
  const r = spawnSync('git', ['--no-replace-objects', ...args], { cwd: repo, encoding: 'utf8',
    timeout: 10_000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1', GIT_NO_LAZY_FETCH: '1' } });
  if (r.status !== 0 || r.error) throw new Error('git-failure');
  return r.stdout;
}
