<!-- AUTO-GENERATED from changelog.md.tmpl — do not edit directly -->
<!-- Regenerate: bun run gen:skill-docs -->
## Step 13: CHANGELOG (auto-generate)

**Post-merge:** Write or refresh exactly one fragment, `changelog.d/<slug>.md`, and leave CHANGELOG.md unchanged. Derive `<slug>` from the current branch by replacing each `/` with `-` and dropping every character outside `[A-Za-z0-9._-]`. Before choosing a path, find this branch's added fragment with `git diff --name-only --diff-filter=A <base>...HEAD -- changelog.d/` (its `README.md` is the mode marker, never a fragment). If one exists, rewrite it in place on every rerun (once a review has read it, only what is wrong); if more than one exists, stop and reconcile to one. Otherwise use the slug path. Save the exact relative path as `FRAGMENT_PATH` for later gates. Use the diff and commit checklist in steps 2-4 and the voice rules in step 5. Write exactly:

   ```markdown
   ---
   bump: micro | patch | minor | major
   ---
   <lead paragraph, then applicable ### Fixed / ### Changed / ### Added sections>
   ```

Replace the displayed alternatives with the lowercase `BUMP_LEVEL` value; the frontmatter has exactly one key, `bump`. The body has no `# ` or `## ` heading and no version/date header. Cross-check every substantive commit against the fragment. The fragment is the only release file in this PR. Skip the in-branch instructions below.

**In-branch only:**

1. Read `CHANGELOG.md` header to know the format.

2. **First, enumerate every commit on the branch:**
   ```bash
   git log origin/<base>..HEAD --oneline
   ```
   Copy the full list. Count the commits. You will use this as a checklist.

3. **Read the full diff** to understand what each commit actually changed:
   ```bash
   git diff origin/<base>
   ```

4. **Group commits by theme** before writing anything. Common themes:
   - New features / capabilities
   - Performance improvements
   - Bug fixes
   - Dead code removal / cleanup
   - Infrastructure / tooling / tests
   - Refactoring

5. **Write the CHANGELOG entry** covering ALL groups:
   - If existing CHANGELOG entries on the branch already cover some commits, replace them with one unified entry for the new version
   - Categorize changes into applicable sections:
     - `### Added` — new features
     - `### Changed` — changes to existing functionality
     - `### Fixed` — bug fixes
     - `### Removed` — removed features
   - Write concise, descriptive bullet points
   - Insert after the observed file header, before the first release entry, dated today
   - Format: `## [X.Y.Z.W] - YYYY-MM-DD`
   - **Voice:** Lead with what the user can now **do** that they couldn't before. Use plain language, not implementation details. Never mention TODOS.md, internal tracking, or contributor-facing details: no tracker codes (GST-123, R-numbers) anywhere in the entry, and a bold lead a user of the project understands without the repository's coined terms (docs/ship-policy.md#plain-titles).

6. **Cross-check:** Compare your CHANGELOG entry against the commit list from step 2.
   Every user-facing change in that list must be represented; add any that is missing.
   Commits with no user-facing effect (merges, version bumps, fixes to work introduced
   earlier on this branch) need no bullet. The entry must reflect every user-facing theme.

**Do NOT ask the user to describe changes.** Infer from the diff and commit history.

7. **Lint the entry (warnings only):** `~/.claude/skills/gstack/bin/gstack-prose-lint CHANGELOG.md --base origin/<base>` reads only the lines this branch added. Rewrite the `PROSE:` lines it names once, then continue.
   A fragment file (policy `changelog_fragments`) also runs `~/.claude/skills/gstack/bin/gstack-plain-title check --changelog <fragment>`:
   no tracker code in the entry and a plain bold lead. What is left after one rewrite is a warning, never a stop.

**NO_VERSION (Step 12):** skip this step; write no CHANGELOG entry or version header.

**Kept (Step 12 `VERSION: <v> kept`):** no version header. Put the entry where the repo's own rule
puts unit-PR notes (its CHANGELOG preamble or a fragment directory it names), else under
`## [Unreleased]`, never under a released heading.

**No CHANGELOG:** when the policy's `changelog` is `null`, or the file it names
(`CHANGELOG.md` by default) is absent at HEAD, print one line,
`CHANGELOG: skipped (none at <path>)`, write nothing and never create the file;
Step 19's PR body carries the release notes instead. A repository with neither a
version source nor a CHANGELOG ships with both lines printed and a receipt whose
`version` is `"none"` (docs/ship-policy.md#ship-receipt).

---
