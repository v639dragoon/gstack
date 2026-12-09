/** Persist upstream attempt receipts and fork per-gate telemetry. */
import type { TemplateContext } from './types';
import { governorAdversarialTelemetry } from './governor-accounting';
import { outsideVoiceFor } from './outside-voice';

export function adversarialPersistResult(ctx: TemplateContext, isShip: boolean): string {
  return `### Persist the review result

Wait until every started task has finished or is confirmed stopped. Then save one
record per source, phase and attempt, before the parent applies queued fixes.
A stopped task without a completed response still has incomplete coverage.

Use the template once per attempt. If it started, \`--finish PASS_START\` consumes
its original token. If it never started because it was unavailable, disabled or
size-gated, omit \`--finish PASS_START\` and set completed/converged false.
Do not create or borrow a token just to save a result.
\`\`\`bash
~/.claude/skills/gstack/bin/gstack-review-log '{"skill":"${isShip ? 'adversarial-review' : 'edge-case-audit'}","timestamp":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'","run_id":"{RUN_ID}","cycle":{N},${isShip ? '"via":"ship",' : ''}"status":"STATUS","source":"SOURCE","host":"${ctx.host}","outside_provider":"${outsideVoiceFor(ctx).id}","outside_status":"OUTSIDE_STATUS","phase":"PHASE","tier":"always","gate":"GATE","effort":"{EFFECTIVE_EFFORT}","effort_source":"{EFFECTIVE_EFFORT_SOURCE}","effort_reason":"{EFFECTIVE_EFFORT_REASON}","commit":"'"$(git rev-parse --short HEAD)"'","completed":COMPLETED,"converged":CONVERGED${isShip ? ',"findings":FINDINGS' : ''}}' --finish PASS_START
\`\`\`
PASS_START belongs to that attempt, not the parent's REVIEW_START. Each token is consumed once.
Fill fields from this attempt, not the parent's ${isShip ? 'Step 9.4' : 'Step 5.8'} result:
- COMPLETED is true only with a completed response. Timeout, failure, refusal or
  missing coverage means false. CONVERGED also requires that the attempt made no edits.
  A fixing pass cannot certify the fixed tree without a fresh full pass.
- PHASE is "${isShip ? 'adversarial' : 'edge-case'}" or "structured". SOURCE is the actual outside provider or
  native in-host source. Preserve its actual OUTSIDE_STATUS; native completion
  never credits outside coverage.
- STATUS is "clean" for a completed pass without findings, "issues_found" for
  a completed pass with findings, or "unavailable" for an incomplete pass.
- GATE is "informational" for ${isShip ? 'adversarial' : 'edge-case audit'} passes. For structured review, use
  "pass" or "fail" from its completed result, "skipped" when size-gated, or
  "informational" with completed:false when coverage is missing.${isShip ? `
- FINDINGS is a JSON array, one record per finding this attempt raised, in Step 9.4's
  shape (\`fingerprint\`, \`severity\`, \`blocking\`, \`raised_by\`, \`ledger_id\`) with ACTION
  \`"open"\` for a blocker (CRITICAL, High or \`Blocks: yes\`) and \`"noted"\` below the floor;
  \`[]\` when it raised none. The receipt counts these rows' blockers, and one still
  \`open\` when the run stops (no later Step 9 row fixed or deferred it) makes
  \`gstack-ship-receipt write\` refuse (\`RECEIPT_BLOCKER_OPEN\`).` : ''}
For Codex, copy effective effort from this pass's gate row; native effort is agent-default.

${ctx.skillName === 'review' && ctx.host !== 'claude' && ctx.host !== 'codex' ? 'Record each dispatched edge-case audit gate using the Edge-case audit telemetry section of `governor-structured.md`.' : governorAdversarialTelemetry(ctx)}

---`;
}
