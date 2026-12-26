<!-- AUTO-GENERATED from governor.md.tmpl — do not edit directly -->
<!-- Regenerate: bun run gen:skill-docs -->
## Governed ship

Before Step 5, run `gstack-review-plan --policy-status`. With `GOVERNED_REVIEW=true`, run
`gstack-diff-manifest origin/<base> [<RUN_ID>]` then `gstack-review-budget plan "$MANIFEST_PATH" --cycle "$CYCLE" --host claude`.
Start CYCLE at 0. Keep RUN_ID, CYCLE, MANIFEST_WTREE and the printed policy flags as literals across calls and handoffs.
Refresh the manifest and plan on the candidate before Step 9. Pass `--run-id "$RUN_ID" --cycle "$CYCLE"` to every Step 9 plan and after `--` on every review pass.
Every review pass also takes `--acceptance <file>`, before `--`, when this work has a plan or acceptance file. Read its `ACCEPTANCE:` line before
any reader starts: that file is what Codex is told this change must do. If it is another task's, or `none` by mistake, run the pass again in a new `--out` with the flag.
After a review fix, run `rerun-check "$RUN_ID" --cycle "$CYCLE"` against the prior reviewed candidate, then increment CYCLE and plan the new one. Stop when the plan refuses an exhausted repair budget.

**The changelog entry comes before the review.** At `CHANGELOG_ENTRY=missing`, HEAD does not hold this branch's entry: before Step 5 choose the bump level (Step 12, item 2),
write the entry (Step 13) and any TODOS entry already due (Step 14), commit them, then refresh the manifest and plan. The lanes, the review and the receipt bind one
committed tree: an entry added later that makes a claim (a measured number, money, sign-in, keys, sessions) needs another read. At Steps 12 to 14
keep that level, change only what is wrong and add only what was approved since.

**Audits.** Before each planned coverage, plan-completion or documentation audit use
`gstack-review-budget dispatch "$RUN_ID" <coverage-audit|plan-completion|doc-release> --cycle "$CYCLE"`.
Bind external plan inputs with `--inputs-hash <hash>`. `AUDIT_REUSE=true` plus `DISPATCH=blocked reason=reused`
carries the saved validated result and decisions without a launch. Settle accepted dispatches through
`gstack-review-budget verdict "$RUN_ID" <gate> <clean|issues_found|error|timeout> --cycle "$CYCLE"`.
Also record each attempt's gate, run id, cycle, skill, model, effort, verdict and manifest tree with `gstack-gate-log`.
Code-reader dispatches and verdicts are recorded by `gstack-review-dispatch`.

When `OUTCOME_MISSING=true`, show `Outcome metadata missing — treating this slice as FINAL (full release review at tier {TIER}). Set it with: ~/.claude/skills/gstack/bin/gstack-outcome set --id <id> --slice <n> [--final] [--flag-flip]`.

Record reviewed findings and resolutions through `gstack-review-budget finding` and `resolve`. Record a reason for accepted
or skipped findings (`--reason "<wrong|intentional|minor|deferred>: <why>"`). Fix and verify every affected instance.
Keep the ordinary review log and approval gates.

**A P2 is fixed while rounds are left, then a note.** One in a `NOTE_BLOCKING_CATEGORIES` category blocks like a P1; any other never does.
Record every confirmed P2 with `finding` in the cycle that raised it, the last one included. While that cycle's plan prints `P2_FIX=true`, pass
`--fix-p2` to Step 9.4's `classify` with `"severity":"P2"`, AUTO-FIX it after the blockers and never ASK, then `resolve` it `fixed`; one that needs
an owner decision is `skipped` as `deferred:`. At `P2_FIX=false` it is a note: never fixed, never another pass.
`## Advisories (not fixed)` replaces `## Review notes`: first every `P2_NOTE:` line of `gstack-review-budget report`, uncapped. With
`AUTOFIX_INFORMATIONAL=false`, then list at most `MAX_ADVISORIES` other below-floor findings and advisory test stubs, with no fixes or approval prompts for them.
At Step 11.5 require `gstack-review-budget complete "$RUN_ID" --cycle "$CYCLE" --require-audits`; at Step 16 add `--final`.
Exit 2 and `INCOMPLETE=` stop advancement. Keep the output of `gstack-review-budget report "$RUN_ID"` with the invocation.
