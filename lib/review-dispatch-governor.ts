/** Governor accounting follows the upstream verbatim send/collect callbacks, including compact passes. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BriefError } from './review-brief';
import { appendEvent, readLedger, type LedgerEvent, type MergedLine } from './review-ledger';
import { loadGovernorPlan, type GovernorMetadata } from './review-governor-packet';
import { runScriptSync } from './script-invocation';
import { sliceMembers, sliceOf } from './review-slices';
import { withFileLock } from './spend-ledger';

function budgetRows(project: string, run: string) {
  const file = path.join(project, 'budgets', `${run}.ledger.jsonl`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(s => JSON.parse(s)) : [];
}

/** A gate's launches and verdicts in one cycle. One more launch than verdict means an attempt never settled. */
export function governorAttempts(project: string, run: string, cycle: number, gate: string): { sent: number; settled: number } {
  const rows = budgetRows(project, run).filter(r => r.gate === gate && Number(r.cycle ?? 0) === cycle);
  return { sent: rows.filter(r => r.record_type === 'dispatch' && r.allowed && !r.verify_of).length, settled: rows.filter(r => r.record_type === 'verdict').length };
}

function context(ledger: string, reader: string, binDir: string) {
  const events = readLedger(ledger);
  const index = events.findLastIndex(e => e.event === 'rendered' && e.reader === reader);
  const render = events[index];
  if (!render?.governor) return null;
  const g = render.governor as GovernorMetadata;
  const repo = String(render.workdir ?? process.cwd());
  const loaded = loadGovernorPlan(repo, binDir, g.run_id, g.cycle);
  const gates = [...new Set([String(render.governor_gate ?? (reader === 'codex-structured' ? reader : '')), ...((render.governor_gates as string[]) ?? [])])].filter(Boolean);
  if (!gates.length) throw new BriefError(`governor gate missing for ${reader}`);
  const records = () => budgetRows(loaded.project, g.run_id);
  const run = (args: string[]) => {
    const r = runScriptSync(path.join(binDir, 'gstack-review-budget'), [...args, '--cycle', String(g.cycle)], { cwd: repo, encoding: 'utf8', timeout: 30_000 });
    if (r.status !== 0) throw new BriefError(`governor ${reader}: ${r.stdout.trim()} ${r.stderr.trim()}`);
  };
  const stamp = (phase: string, extra: Record<string, unknown>) => appendEvent(ledger, { event: 'program', kind: `governor-${phase}`, reader, render_index: index, ...extra });
  const episode = events.slice(index + 1).filter(e => e.reader === reader && e.render_index === index);
  return { g, gates, records, run, stamp, episode, render };
}

export function governorSent(ledger: string, reader: string, binDir: string): void {
  account(ledger, reader, () => recordGovernorSent(ledger, reader, binDir));
}

function account(ledger: string, reader: string, fn: () => void): void {
  if (reader.includes('#')) withFileLock(ledger + '.governor', fn, { timeoutMs: 60_000 });
  else fn();
}

function recordGovernorSent(ledger: string, reader: string, binDir: string): void {
  const c = context(ledger, reader, binDir);
  if (!c) return;
  for (const gate of c.gates) {
    const rows = c.records().filter(r => r.gate === gate && Number(r.cycle ?? 0) === c.g.cycle);
    const dispatches = rows.filter(r => r.record_type === 'dispatch' && r.allowed && !r.verify_of);
    const verdicts = rows.filter(r => r.record_type === 'verdict');
    // A parent may have reserved the strict slot before consent. Consume that reservation once;
    // otherwise the callback reserves it. Re-sending a still-pending prompt is idempotent, not a new launch.
    if (dispatches.length <= verdicts.length) {
      if (gate === 'native-adversarial' || gate.startsWith('upstream-')) c.run(['register-upstream', c.g.run_id, gate, '--model', reader === 'outside-voice' ? 'unknown' : 'sonnet']);
      c.run(['dispatch', c.g.run_id, gate]);
    }
    c.stamp('sent', { gate, attempt: Math.max(dispatches.length, verdicts.length + 1) });
  }
}

type Collection = { sha: string; review: boolean; lines: MergedLine[] };

export function governorCollected(ledger: string, reader: string, binDir: string, result: Collection): void {
  account(ledger, reader, () => recordGovernorCollection(ledger, reader, binDir, result));
}

/** A split reader owes one logical verdict after every matching slice has returned. */
function collectedSlices(events: readonly LedgerEvent[], render: LedgerEvent, gate: string, attempt: unknown) {
  const slice = sliceOf(render)!;
  return sliceMembers(events, render).map(member => {
    if (!member || member.pass !== render.pass || member.tree !== render.tree || member.workdir !== render.workdir) return undefined;
    const part = sliceOf(member);
    if (!part || part.diff_base !== slice.diff_base || part.kept_sha256 !== slice.kept_sha256) return undefined;
    const renderIndex = events.indexOf(member);
    return events.findLast(e => e.kind === 'governor-slice-collected' && e.render_index === renderIndex &&
      e.reader === member.reader && e.gate === gate && e.attempt === attempt);
  });
}

function recordGovernorCollection(ledger: string, reader: string, binDir: string, result: Collection): void {
  const c = context(ledger, reader, binDir);
  if (!c) return;
  const sliced = sliceOf(c.render) !== undefined;
  const event = sliced ? 'slice-collected' : 'collected';
  for (const gate of c.gates) {
    const sent = c.episode.filter(e => e.kind === 'governor-sent' && e.gate === gate).at(-1);
    if (!sent) throw new BriefError(`governor ${reader}: collect requires its accounted verbatim sent callback`);
    const prior = c.episode.find(e => e.kind === `governor-${event}` && e.gate === gate && e.attempt === sent.attempt);
    if (prior) {
      if (prior.output_sha256 !== result.sha) throw new BriefError(`governor ${reader}: changed output requires a fresh accounted attempt`);
      if (!sliced) continue;
    }
    let critical = result.lines.filter(l => /^(CRITICAL|Critical|High|HIGH|P[01]|FIXABLE)$/.test(l.label)).length;
    let informational = result.lines.length - critical;
    let review = result.review;
    if (sliced) {
      if (!prior) c.stamp(event, { gate, attempt: sent.attempt, output_sha256: result.sha, review, critical, informational });
      const parts = collectedSlices(readLedger(ledger), c.render, gate, sent.attempt);
      if (!parts.every(part => part !== undefined)) continue;
      const settled = c.records().filter(r => r.record_type === 'verdict' && r.gate === gate && Number(r.cycle ?? 0) === c.g.cycle);
      if (settled.length >= Number(sent.attempt)) continue;
      review = parts.every(part => part.review === true);
      critical = parts.reduce((n, part) => n + Number(part.critical), 0);
      informational = parts.reduce((n, part) => n + Number(part.informational), 0);
    }
    const verdict = !review ? 'error' : critical + informational ? 'issues_found' : 'clean';
    c.run(['verdict', c.g.run_id, gate, verdict, '--critical', String(critical), '--informational', String(informational)]);
    c.stamp('collected', { gate, attempt: sent.attempt, output_sha256: result.sha, verdict });
  }
}
