/** Governed ship reviews use the upstream transition table and two reader roles. */
import { ROLE_EFFORT, type Dispatch as UpstreamDispatch, type ReviewPlan } from './review-depth';
import type { GovernorMetadata } from './review-governor-packet';

export type Dispatch = UpstreamDispatch & { governor?: GovernorMetadata; governor_gate?: string; governor_gates?: string[]; governor_floor?: boolean };
export type GovernorReviewPlan = Omit<ReviewPlan, 'dispatches'> & { dispatches: Dispatch[]; governor?: GovernorMetadata; risky_full_review?: boolean };
export type GovernorPlanInput = { run_id: string; cycle: number; plan: any; bug_class: string[] };

export function governorPlan(
  plan: ReviewPlan,
  governor: GovernorPlanInput,
  options: { lastingHarm: boolean; protectedFix: boolean },
): GovernorReviewPlan {
  const g = governor.plan;
  const metadata: GovernorMetadata = {
    run_id: governor.run_id, cycle: governor.cycle, tier: g.tier, routed_effort: g.codexEffort,
    specialist_reasons: [g.tierSource ?? 'governor-tier'], bug_class: governor.bug_class,
  };
  const { step } = plan.next;
  const reading = step === 'full' || step === 'scoped';
  const redTeam = reading && (g.tier === 'D' || options.lastingHarm);
  const codex = reading || step === 'voices';
  const dispatches: Dispatch[] = [];
  if (redTeam) dispatches.push({
    role: 'red-team', name: 'red-team', effort: ROLE_EFFORT['red-team'], exclude: [],
    governor: metadata, governor_gate: 'red-team', governor_floor: true,
  });
  if (codex) dispatches.push({
    role: 'outside-voice', name: 'codex-structured', effort: 'full', exclude: [],
    governor: metadata, governor_gate: 'codex-structured', governor_floor: true,
  });
  return {
    ...plan, dispatches, governor: metadata, risky_full_review: options.protectedFix,
    skipped: [ ...(reading && !redTeam ? ['red-team (governed ship below D, no lasting harm)'] : []) ],
  };
}
