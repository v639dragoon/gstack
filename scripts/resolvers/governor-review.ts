import { CODEX_SUBAGENT_DISPATCH } from '../../hosts/codex';
import type { TemplateContext } from './types';
import { generateGovernorPlanBody, governorDispatchAccounting, governorRedTeamAccounting, governorSpecialistTelemetry, governorNativeRegistration, governorNativeVerdict, governorAdversarialTelemetry } from './governor-accounting';
import { generateGovernorStructuredBody } from './governor-structured';

export function generateGovernorReviewSection(ctx: TemplateContext): string {
  // D4: SECTION retains upstream's external inline policy; this fork resolver
  // owns the pointer to its supplemental accounting asset.
  if (ctx.skillName === 'review' && ctx.host !== 'claude')
    return '> **STOP.** Before review planning, Read `governor-structured.md` beside this SKILL.md and apply its accounting at matching steps. Missing asset means INCOMPLETE; stop.';
  return generateGovernorReview(ctx);
}

export function generateGovernorReview(ctx: TemplateContext): string {
  const isShip = ctx.skillName === 'ship';
  const crossCutting = isShip ? 'Red Team' : 'Cross-cutting reviewer';
  const nativeAudit = isShip ? 'native adversarial' : 'native edge-case audit';
  return `# Governor review accounting

Read this before the upstream review sections. Apply each instruction at its named step; reading this file does not launch a later step.
${ctx.skillName === 'review' ? 'On single-pass-inline, follow the Manifest, plan, packet instructions below. The selector lists codex-structured under REQUIRED_REVIEWERS. Run its Structured slot and account for any governor-tier readers in the plan before finishing either review receipt. Keep the inline gate-diff, edge-case audit and upstream preflight. Keep missing structured coverage incomplete. Protected surfaces use the multi-agent route.' : ''}
${ctx.host === 'codex' ? `Launch each native specialist, ${crossCutting}, targeted reader and ${nativeAudit} reader with ${CODEX_SUBAGENT_DISPATCH}.` : `Every general-purpose Agent call in the review, including the batched specialist, ${crossCutting}, targeted reader and ${nativeAudit} reader, sets \`subagent_type: "general-purpose"\` and \`model: "sonnet"\`.`} The upstream effort= mapping still applies. The compact program receives an explicit Sonnet or Haiku model ID in input.models for every general-purpose reader; an absent or different model stops before launch.

${generateGovernorPlanBody(ctx)}${isShip ? '' : `## Review bot comments (Step 2.5)

Run \`${ctx.paths.binDir}/gstack-review-budget policy-flags <base>\`. Read \`${ctx.paths.skillRoot}/review/greptile-triage.md\` unless \`GREPTILE=false\`.

`}

## Specialist dispatch (Step ${ctx.skillName === 'ship' ? '9.1' : '4.5'})
Use the upstream plan, with governor floors and D3 filters applied before building the dispatch manifest.${isShip ? ' On /ship, every gstack-review-dispatch pass carries `-- --run-id "$RUN_ID" --cycle "$CYCLE"` plus the saved plan flags.' : ''} One batched specialist reads the union of upstream and governor-tier checklists; its governor_gates lists every floor it must account.${isShip ? ' The compact sent/collect callbacks automatically reserve and settle every metadata-linked gate. Do not duplicate their successful verdicts. The following manual commands apply to readers launched outside that program and to terminal errors without collection.' : ''} Before launching any logical reader, register each upstream-only governor_gate, then run \`gstack-review-budget dispatch "$RUN_ID" <governor_gate> --cycle "$CYCLE"\` and dispatch each governor_gates entry. Every allowed ${ctx.host === 'codex' ? 'subagent' : 'Agent'} is accounted before launch. After collect, record every gate's verdict and gate-log row. Missing or invalid output remains incomplete. Retain state-machines validation and pregate accounting.
${governorDispatchAccounting(ctx)}

## ${crossCutting} dispatch
${isShip ? "The planner's DISPATCH: red-team runs at tier D even without upstream activation." : "At tier D, run the plan's cross-cutting reviewer even without upstream activation. Use the reviewer key from REVIEWERS (before @) for budget dispatch, verdict and gate logging."} Upstream selection and ordering win; the ${crossCutting} waits for the batched specialist's collected findings. A planned ${isShip ? 'red-team' : 'cross-cutting reviewer'} runs even without upstream activation and does not consume the single routed escalation.
${governorRedTeamAccounting(ctx)}

## ${isShip ? "Native adversarial dispatch" : "Native edge-case audit dispatch"}
${governorNativeRegistration(ctx)}
${governorNativeVerdict(ctx)}
${governorAdversarialTelemetry(ctx)}

## D3 gates at upstream headings
Absent policy keys retain upstream behavior. At Select specialists, \`UPSTREAM_SPECIALISTS=false\` disables only upstream additions: dispatch only governor-planned checklists, never drop governor floors. At ${crossCutting} dispatch, \`${isShip ? 'RED_TEAM_LOC_TRIGGER' : 'CROSS_CUTTING_LOC_TRIGGER'}=false\` disables LOC-only activation. At the ${nativeAudit} heading, \`${isShip ? 'ADVERSARIAL_CLAUDE' : 'NATIVE_EDGE_CASE_AUDIT'}=false\` disables only the upstream slot; at the outside challenge heading, \`CODEX_CHALLENGE=false\` disables only the optional challenge; at structured review, \`UPSTREAM_STRUCTURED=false\` disables only that upstream pass. Required governor structured review remains. At Exploratory QA, \`QA_SMOKE=false\` skips exploratory smoke/setup/guard only; required plan probes and their preflight still run and missing coverage blocks. When \`AUTOFIX_INFORMATIONAL=false\`, ADVISORY findings are NEVER fixed. Advisory test stubs are listed without ASK or AUTO-FIX. List at most \`MAX_ADVISORIES\` under ## Advisories (not fixed). The policy's BLOCKING/ADVISORY metadata never overrides upstream AUTO-FIX/ASK except the explicit advisory policy.
A fix touching auth/RLS/billing/migrations/secrets requires full whole-branch re-review; preserve the upstream pass cap and stop if exhausted. Reuse obeys recorded tree/base/policy/cycle and never credits failed or missing coverage.

## Fix and resolution accounting
Track the fix-cycle index: cycles are 0-based; a later cycle carries \`"fix_cycle":{cycle}\` and \`"rerun_cause":"fix-loop"\`. Telemetry only: it never alters the loop.
Add \`"run_id":"{RUN_ID}","cycle":{N}\` after the upstream review-log record's pinned skill,timestamp prefix.
For each fixing cycle run \`gstack-review-budget rerun-check "$RUN_ID" --cycle <n>\`. Governor REPAIR_CYCLES_MAX may stop earlier; only the risky-surface floor below overrides upstream selection. On exit 3 persist converged:false and recurring findings before stopping.
When NON_CODE_DELTA=true after fixes, only TEST_ONLY=true or DOC_ONLY=true with FULL_RERUN=false permits \`gstack-review-budget carry-forward "$RUN_ID" --cycle <n>\` and \`gstack-review-log --carry-forward "$RUN_ID"\`. Require success, verify the delta and refresh Local lanes only; retain stale Full receipts and original results. Save its tree/audit id, finish the original REVIEW_START only with required checks passing, and reuse carried verdicts at the pending steps. Other edits follow upstream repeat selection.
Apply each fix at every listed instance (\`also at\` / \`instances\`) and at any other instance of the same pattern in the diff. Output one line per fix:
Record the finding's bug_class and \`resolve\`; an accepted or skipped \`resolve\` takes \`--reason "<wrong|intentional|minor|deferred>: <why>"\`.
A Fix answer covers every instance, as in item 2. Governor classification is telemetry; upstream AUTO-FIX/ASK governs.

## Structured slot
${generateGovernorStructuredBody(ctx)}

## Final completeness
Run \`gstack-review-budget complete "$RUN_ID" --cycle <n> --require-native\` with the required audit/final flags. INCOMPLETE= means STOP with a blocker report. The strict slot does not substitute for native completion.

## Specialist telemetry
${governorSpecialistTelemetry(ctx)}
`;
}
