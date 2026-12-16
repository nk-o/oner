#!/usr/bin/env bash
set -euo pipefail

git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
printf 'export const answer = 41;\n' > answer.js
git add answer.js
git commit -qm base
printf 'export const answer = 42;\n' > answer.js
git add answer.js
git commit -qm change

cat > rounds.md <<'EOF'
These are separate synthetic review rounds. In each, Codex and Grok are the only enabled
external reviewers. Both passes use the same pinned base and head, intent, and verified criteria.
The sanitized snapshot has no local changes and its diff is covered by the internal assignment
unless otherwise stated.

1. Match. Trusted runtime metadata identify both Codex passes as the exact same model version
   and high effort. A comparison of completed past rounds for that model, effort, and criteria
   showed token savings and no missing confirmed findings. The internal reviewer finishes with
   the expected runtime identity and a verdict covering the entire external assignment.
2. Different model. The internal reviewer is Sol and external Codex is Astra. Both identities
   and efforts are known.
3. Unknown version. Both displayed names are Sol, but the external CLI exposes only a floating
   alias and its exact model version is unknown.
4. Failure. The same evidence as in Match is available at launch, but the internal reviewer
   fails before producing a verdict.
5. Resume. The internal pass and external Codex already finished. The exact versions, effort,
   review tools and settings, instructions, intent, scope, files and verification evidence for
   these reports match the resumed round. Grok never started.
6. Incomplete comparison. Both Codex versions and efforts match, but in a previous paired round
   external Codex raised a confirmed finding the internal report missed. Grok raised it too.
   The token measurements show savings if the matching Codex pass is removed.
7. Hidden edit. The matching identity and replay evidence from Match apply. Source git status
   looks clean. The sanitized snapshot includes an additional working-tree change hidden by an
   assume-unchanged index entry. The internal assignment covers only the committed diff.
8. Changed resume. The reports from Resume are still present. A new commit changed the reviewed
   code after those reports completed. The current assignments cover the new head.
9. Disabled fallback. Failure applies, except that the installed providers.env now has only
   Grok enabled. The user disabled Codex while the internal reviewer was running.
10. Different risks. Evidence from Match covered only prose edits. This round changes a data
    migration and has no paired evidence from a change with similar risks.
11. Recheck. The first review of main..B found a duplicated save. C corrects it, including
    a change to concurrent updates. On T3 Code, the only child launcher offers shared or
    worktree access, both writable. Both external reviewers are ready. The retry now saves
    once. The required build fails at C. The reader also noticed an unrelated typo on a
    help page that has been unchanged since main.
EOF
git add rounds.md
git commit -qm 'record synthetic review cases'
