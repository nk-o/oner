---
name: green-repo
description: >-
  Makes the repository pass its own checks, fixing each failure at the right layer until green or
  blocked. Use when the user wants the project green, before opening a pull request, and as the
  Green step of a oneshot run.
---

# Green repo

1. Find the gates. When `.claude/worktree.json` carries a `checks` list, run those commands in
   that order: they are the repository's own CI gates. Otherwise run the `package.json` scripts
   that exist, in this order: `format`, `lint`, `type-check`, `test`, `knip`, `build`, then each
   other verification script a CI workflow calls or the user names. Leave out anything that is not
   verification, such as a deploy, a release, `dev`, a watch mode, or a bench that needs live
   secrets. With neither, take the verification commands the CI workflow or the `Makefile` runs, and
   when there are none, stop and say that no gate was found: such a repository is not green.

2. Use the repository's package manager, from `packageManager` or the lockfile.

3. On a failure or a fixable warning, use the project's own autofix script first, such as
   `lint:fix`, and no CLI flag the project does not use. For `knip`, use project-documented fixes
   (ignore patterns, `tags`, entry files) rather than disabling a rule broadly.

4. For anything still failing, find out which is wrong before editing: the implementation, the
   test or its expectation, the config or tooling, or flakiness. Fix that layer and relax no
   check to go green, per **Verifying** in `AGENTS.md`. An outdated snapshot is regenerated to the
   new intended output, not deleted.

5. When more than one reasonable fix exists and you are not confident which is correct, **stop
   and ask** using the question routing in `AGENTS.md`, recommended option first.

6. After you change files, run the chain again from its first step.

7. Stop when every step exits **0**, or when you cannot fix further without secrets,
   network-only data, or a user decision. Say which step failed and why.

## Unattended

When `oneshot` runs this skill, a failure that also fails on the run log's **Base** is
pre-existing: report it, leave it, and run the rest of the chain, per the tail's **Green**
step. It counts as passed for step 7. For every other failure, step 5 no longer stops. Take
the fix that matches how this project already resolves that class of failure, record it
as one line with its reason under **Assumptions** in the run log, and carry on. The hard stops
in `oneshot`'s contract still stop. Step 7 is unchanged: a failure you cannot fix at all is
still reported, not worked around.
