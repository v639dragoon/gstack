/** Which local test results an earlier pregate pass may lend this one (lib/pregate/prior-reuse.ts holds the rules). */
import { spawnSync } from '../../spawn-sync';
import { ALWAYS_RUN_PATH, alwaysRunTests, selectLanes, type Selection } from '../lane-selection';
import { priorReuse } from '../prior-reuse';
import type { PregateContext } from '../types';

/** Resolve the delta with the same selector; all process I/O stays in these injected readers. */
export function priorForPlan(ctx: PregateContext, sel: Selection, runtime: string) {
  const git = (args: string[]): string | null => {
    const r = spawnSync('git', args, { cwd: ctx.repoRoot, env: ctx.env, encoding: 'utf8', timeout: 30_000, maxBuffer: 16 * 1024 * 1024 });
    return r.status === 0 ? r.stdout : null;
  };
  return priorReuse({ prior: ctx.prior, enabled: ctx.priorReuse, policy: ctx.configLabel, policyDigest: ctx.configDigest, base: ctx.base, tree: ctx.wtree, runtime, localTests: sel.localTests }, {
    git, select: touched => selectLanes({ ...ctx, touched, explain: [] }),
    always: () => {
      const entry = git(['ls-tree', ctx.mergeBase, '--', ALWAYS_RUN_PATH]);
      if (entry === null) throw new Error('unreadable base always-run entry');
      const text = entry ? git(['show', `${ctx.mergeBase}:${ALWAYS_RUN_PATH}`]) : null;
      if (entry && (text === null || !/^100(?:644|755) blob /.test(entry))) throw new Error('unreadable base always-run file');
      return alwaysRunTests(ctx.repoRoot, sel.localTests, text).tests;
    },
  });
}
