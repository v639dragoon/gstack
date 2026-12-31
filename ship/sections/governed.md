<!-- AUTO-GENERATED from governed.md.tmpl — do not edit directly -->
<!-- Regenerate: bun run gen:skill-docs -->
# Ship in a governed repository

Refresh the pull request's actual base branch from its remote. Check it with
`gstack-diff-manifest origin/<base> --head "$(git rev-parse HEAD)"`. Use only the `GOVERNED` line here. A yes means the base
tracks a policy with a routing object. With `GOVERNED=no` use the main page. If the base or its policy
can't be read, stop and say why. A change to the policy in this branch has no say in this ship.

## Start once

Before any ship work, if `GSTACK_SHIP_TOKEN_CAP` is set and `GSTACK_SHIP_CHILD` is unset, write a short
brief with the goal, decisions, the acceptance criteria word for word, and what the person must
be told. Run `gstack-ship-child --brief <file>` once in this worktree. Wait for it to exit, read its
printed log and report the outcome. If the start is refused, say so and ship here. A child or a ship
already under way stays in its session. If a started child fails, report where it stopped.

## Commit, test, push, open a draft

Commit the changelog and TODOS fragments and doc fixes before the first read. Run the main page's
tests and push. Use `gstack-post pr-create --draft` with the main page's title, body and base arguments.
If a PR already exists, put it back in draft before review. Say in the body how to undo the change,
or name the harm that remains after a revert as on the main page.

## Read the pushed commit

Run `gstack-diff-manifest origin/<base> --head <pushed-sha>` for the tier and Codex route. A classifier or
policy error is tier D. If the route can't be read, or the effort is xhigh or ultra, stop in draft.
Use the policy's `routing.models["codex-structured"][tier]` or the project's Codex model at medium.
Resolve the model with `gstack-codex-model resolve --model <model-or-empty> --effort <effort> --selection-only`.

Write each reader's prompt with `gstack-land-check brief --pr <n> --sha <sha> --out <file>`.
Add the acceptance criteria verbatim and this rule to each brief, above its first divider so the
reader sees it alongside any base `readers.brief_note`:

> A finding blocks only with a quoted source line and a verified trigger introduced by the change.
> It must happen on a normal path or through an ordinary mistake, retry or race a real user could
> hit, or, however rarely, cost money, lose or expose customer data, or delete or take over an
> account. A verified problem with security, sign-in, access, data safety or a data migration is
> always serious, however small it looks. Give the path, line, evidence and trigger for each serious
> finding. Everything else is minor and goes in ordinary sentences. Keep the brief's reply format.

Codex reads every change, including docs. Send the brief to
`gstack-codex-probe run-with-timeout --effort <effort> --request-effort <effort> 1800 codex exec - -s read-only --model <resolved-model> -c 'skills.include_instructions=false' -o <reply>`
on stdin. At tier D or when the body names lasting harm, start a read-only subagent with
`model: "sonnet"` at the same time, using a second brief with `--attack`. These are the only readers.
Give each whole reply to `gstack-land-check record --pr <n> --sha <sha> --by <actual-model> --from <reply>`,
with `--attack` for Sonnet. Name Codex as `Codex <actual-model>`. Follow the main second-look page's
comment publishing instructions if the command prints `HOST_PUBLISH:`.
Retry a failed or unfinished reader once with a fresh reply file. If either fails twice, say
which read is missing and stop in draft. Keep any findings that were recorded.

## Fix, read again, and stop at the PR

Write and run a failing test before fixing each serious finding. Commit, test and push the fix,
then use `gstack-land-check close` with its ID and the fix and test evidence from the second-look page.
Fix minor findings while there is room for one round at tiers A and B or two at C and D. Put every
remaining minor finding first in the PR body, following the main page's rule for private findings.
If a reader calls a problem with security, sign-in, access, data safety or a data migration minor, it
still blocks: fix it whatever the round, or stop in draft.

After any fix, start a fresh Codex read with `--since <last-read-sha>` on both `brief` and `record`.
Check the fix with `gstack-diff-manifest origin/<base> --head <sha> --since <last-read-sha>`. On
`READ_WHOLE=none` the branch only took in its base: the earlier reads still count, so start none. On
`READ_WHOLE=yes` (the fix touches auth, access rules, billing, migrations, secrets or another
protected surface), both readers start together on the whole change. If a new tier or harm calls
for an attack read with no earlier attack read to carry forward, start a whole attack read alongside Codex.
Where the repository's own rules ask for a whole read, such as after a changed contract, Codex reads the whole change.
Keep going until every serious finding is closed and the current head has the required reads. When
those rounds are used up and a finding still blocks, take one extra round on your own, then ask the person before a second one.
With nobody to ask, stop in draft and list what is open. Rounds already recorded on the PR count.

Check the current PR head and its recorded reads with `gstack-land-check`. Use `--tests-checked`
only if you checked the tests on that head yourself. Mark the PR ready with `gh pr ready`, then
stop. Only the person's own word "Merge" authorizes a separate merge. From this page, never merge,
arm auto-merge, tag, release or change VERSION.
