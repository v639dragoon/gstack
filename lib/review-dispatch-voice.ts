/** Step 11 runs the one governed outside voice through the existing staged pass and provider runner. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BriefError, checkRequiredInput, checkReviewedTree, checkoutRoot, checkoutTree, promptHash } from './review-brief';
import { governedVerdict } from './outside-review-result';
import { outsideConsent } from './outside-consent';
import { familyOf } from './outside-voice-record';
import { appendEvent, outsideVoiceRecord, parseReply } from './review-ledger';
import { governorAttempts } from './review-dispatch-governor';
import { loadGovernorPlan } from './review-governor-packet';
import { markReader, readManifest, writeManifest } from './review-pass';
import { readGovernedPolicy } from './review-policy';
import { runScriptSync } from './script-invocation';
import { withFileLock } from './spend-ledger';

const VOICE = 'outside-voice/codex-structured';

function printOutsideRecord(ledger: string): void {
  const record = outsideVoiceRecord(ledger);
  if (record?.status !== 'completed' || record.reviewer !== 'codex-structured') throw new BriefError('the collected Codex reader lacks its outside-voice record');
  const { provider, model } = record;
  process.stdout.write(`OUTSIDE_RECORD: ${JSON.stringify({ outside_provider: provider, outside_model: model, outside_status: record.status }).slice(1, -1)}\n`);
}

export function governedReplyAccepted(text: string): boolean {
  const { findings, verdict } = parseReply(VOICE, text, true, true);
  return verdict?.state === 'valid' && verdict.agrees === true &&
    governedVerdict(text) === (findings.length ? 'FINDINGS' : 'CLEAN');
}

/** The lock spans the whole read, two attempts of 9 minutes, so a rerun can never take over a live one. */
export function runGovernedVoice(file: string | undefined, nativeModel: string | undefined, binDir: string): number {
  if (!file) throw new BriefError('governed-voice needs --manifest <file>');
  try {
    return withFileLock(file + '.governed-voice', () => readStagedVoice(file, nativeModel, binDir), { staleMs: 20 * 60_000 });
  } catch (e) {
    if (/^timed out waiting for /.test((e as Error).message)) throw new BriefError('this governed Codex read is still running; wait for that command to finish');
    throw e;
  }
}

function readStagedVoice(file: string, nativeModel: string | undefined, binDir: string): number {
  const manifest = readManifest(file);
  const reader = manifest.readers.find(r => r.reader === VOICE && r.governor_gate === 'codex-structured');
  if (!reader?.governor || !reader.file || !reader.sha256 || !reader.tree) throw new BriefError('stage voices before launching the governed Codex reader');
  if (reader.state === 'collected') {
    printOutsideRecord(manifest.ledger);
    return 0;
  }
  // Under the lock no other read is live, so a reader left mid-launch belongs to a run that was cut off.
  const cutOff = reader.state === 'intent' || reader.state === 'created';
  if (reader.state !== 'rendered' && !cutOff) throw new BriefError(`governed Codex reader is ${reader.state}; inspect the saved attempt before starting another pass`);
  const root = checkoutRoot();
  if (!readGovernedPolicy(root)) throw new BriefError('governed Codex requires a tracked repository routing policy');
  const { run_id: run, cycle } = reader.governor;
  const { plan, project } = loadGovernorPlan(root, binDir, run, cycle);
  const env: NodeJS.ProcessEnv = { ...process.env, GSTACK_CODEX_VOICE: '' };
  delete env.GSTACK_OUTSIDE_RUNNER;
  const bin = (name: string, args: string[], timeout = 30_000) =>
    runScriptSync(path.join(binDir, name), args, { cwd: root, encoding: 'utf8', timeout,
      env });
  // Check consent before probing the model. The provider runner checks again at its send boundary.
  const consent = outsideConsent({ userInvoked: false });
  if (!consent.allowed) throw new BriefError(consent.lines.join('\n'));
  const effort = plan.codexEffort;
  const readinessStarted = Date.now();
  const resolution = bin('gstack-codex-model', ['resolve', '--model', plan.codexModel ?? '', '--effort', effort], 540_000);
  if (resolution.stderr) process.stderr.write(resolution.stderr);
  const model = /^CODEX_MODEL='([A-Za-z0-9._-]+)'$/m.exec(resolution.stdout ?? '')?.[1];
  if (resolution.status !== 0 || !model || familyOf(model) !== 'openai') throw new BriefError('governed Codex model unavailable; configure a runnable project default and restart Step 11');
  const modelSource = /^CODEX_MODEL_SOURCE='(\w+)'$/m.exec(resolution.stdout)?.[1];
  const fallback = /^CODEX_MODEL_SUBSTITUTION_REASON='(.*)'$/m.exec(resolution.stdout)?.[1];
  appendEvent(manifest.ledger, { event: 'program', kind: 'governor-model', reader: VOICE, model, effort,
    requested: plan.codexModel ?? 'default', source: modelSource, ...(modelSource === 'fallback' ? { substitution_reason: fallback } : {}) });
  const role = ['--ledger', manifest.ledger, '--role', 'outside-voice', '--name', 'codex-structured'];
  const settle = (verdict: string) => {
    const terminal = bin('gstack-review-budget', ['verdict', run, 'codex-structured', verdict, '--cycle', String(cycle)]);
    if (terminal.status !== 0) throw new BriefError(`cannot record failed Codex attempt: ${terminal.stderr} ${terminal.stdout}`);
  };
  let first = 1;
  if (cutOff) {
    const { sent, settled } = governorAttempts(project, run, cycle, 'codex-structured');
    if (sent > settled) settle('error');
    first = sent + 1;
  } else {
    markReader(manifest, VOICE, 'intent');
    markReader(manifest, VOICE, 'created', { path: 'codex-cli' });
    writeManifest(file, manifest);
  }
  let failure = cutOff ? 'the last attempt was cut off' : '';
  for (let attempt = first; attempt <= 2; attempt++) {
    if (promptHash(fs.readFileSync(reader.file, 'utf8')) !== reader.sha256 || checkoutTree(root) !== reader.tree)
      throw new BriefError('the governed prompt or its bound tree changed; plan a fresh pass');
    const sent = bin('gstack-review-dispatch', ['sent', ...role, '--sent', reader.file]);
    if (sent.status !== 0) throw new BriefError((sent.stderr || sent.stdout).trim());
    const output = path.join(manifest.out, `codex-structured-attempt-${attempt}.md`);
    const timeout = Math.max(1, 540_000 - (attempt === first ? Date.now() - readinessStarted : 0));
    const result = bin('gstack-outside-voice', ['run', '--runner', 'codex-cli', '--gate', 'structured', '--pass', 'structured',
      '--governed-brief', '--effort', effort, '--model', model, '--prompt', reader.file, '--out', output,
      '--timeout-ms', String(timeout), '--json'], timeout + 15_000);
    let reply: ReturnType<typeof JSON.parse> = null;
    try { reply = JSON.parse(result.stdout); } catch {}
    const text = fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '';
    const valid = result.status === 0 && reply?.status === 'completed' && ['clean', 'findings'].includes(reply.verdict?.verdict) &&
      reply.input_sha256 === reader.sha256 && checkRequiredInput(text).ok && checkReviewedTree(text, reader.tree).ok &&
      governedReplyAccepted(text);
    const timedOut = reply?.status === 'timeout' || (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
    const verdict = valid ? (governedVerdict(text) === 'FINDINGS' ? 'issues_found' : 'clean') : timedOut ? 'timeout' : 'error';
    bin('gstack-gate-log', [JSON.stringify({
      record_type: 'gate', run_id: run, skill: 'ship', gate: 'codex-structured', purpose: 'semantic code review',
      trigger: 'review-plan', model, effort, effort_source: 'routed', model_routed: true,
      model_requested: plan.codexModel ?? 'default', model_substituted: modelSource === 'fallback',
      ...(modelSource === 'fallback' ? { model_substitution_reason: fallback } : {}),
      status: valid ? 'completed' : 'unavailable', verdict, fix_cycle: cycle, attempt,
      elapsed_s: reply?.wall_s ?? null,
      ...(Number.isFinite(reply?.usage?.total_tokens) ? { tokens: { total: reply.usage.total_tokens, source: 'codex-events' } } : {}),
      manifest_wtree: plan.wtree,
    })]);
    if (valid) {
      const collected = bin('gstack-review-dispatch', ['collect', ...role, '--merged', manifest.merged, '--output', output,
        '--outside-provider', 'codex-cli', '--outside-model', model, ...(nativeModel ? ['--native-model', nativeModel] : [])]);
      if (collected.status !== 0 || !/^COLLECT: /m.test(collected.stdout)) throw new BriefError(`governed Codex collection failed: ${collected.stderr} ${collected.stdout}`);
      markReader(manifest, VOICE, 'collected', { output });
      writeManifest(file, manifest);
      process.stdout.write(collected.stdout);
      printOutsideRecord(manifest.ledger);
      return 0;
    }
    failure = reply?.reason ?? (result.error?.message || result.stderr.trim() || 'missing or invalid review evidence');
    settle(verdict);
  }
  markReader(manifest, VOICE, 'failed', { error: failure });
  writeManifest(file, manifest);
  process.stderr.write(`INCOMPLETE=codex-structured (${failure}; two attempts saved)\n`);
  return 2;
}
