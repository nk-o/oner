---
name: implement
description: >-
  Executes an approved spec end to end, working through its plan.md task by task until every
  checkbox is ticked and every acceptance criterion is verified in the running product. Reads
  throwaway specs from .oner/ and kept ones from specs/. Use when the user asks to implement,
  build, or continue a spec, or names a spec folder. Needs an approved plan.md; without one, run
  /spec first.
argument-hint: "[spec folder; defaults to the only one with unchecked tasks]"
---

Specs with unchecked tasks in this repo:

!`r="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"; out=$(grep -rl --include=plan.md -- "- \[ \]" "$r/.oner" "$r/specs" 2>/dev/null); echo "${out:-(none)}"`

# Implement: execute the plan

Spec folder: $ARGUMENTS. When omitted: if exactly one spec above has unchecked tasks, take
it; otherwise ask which one. A folder under `.oner/` exists only to build this branch. Git
ignores it, so its plan.md never enters a commit and needs no cleanup once the feature ships.
A folder under `specs/` is committed, so edits to it belong in a stage commit like any file.

Read plan.md, and spec.md when the folder has one, fully before the first edit. A plan-only
spec carries its acceptance criteria and decisions at the top of plan.md under **Done when**
and **Decisions**. Everything below is a standing instruction for the whole run, not a
one-time step.

## Preflight

- The working tree must be clean; if it is not, stop and ask. One expected leftover: the
  `.gitignore` line /spec adds for `.oner/` folds into the first stage commit instead of
  blocking the run.
- When plan.md has a `Planned at.` line, run `git diff --stat <sha>..HEAD -- <every file the
  unchecked tasks name>`. When it lists a file, read what changed before the first edit. A task
  the change only moved or renamed is fixed in place, and a task the change already did is
  ticked, each with a line under Deviations. A change that contradicts a decision is a conflict
  with the spec.
- Run the project's standard checks once for a baseline. A pre-existing failure gets
  reported, not silently fixed.

## Loop

Take the next unchecked task in plan order:

1. Implement exactly what the task says, in the smallest change that satisfies it.
2. Run the task's check and make it pass.
3. Tick the checkbox in plan.md.

At each stage boundary: run the stage's Verify step, then commit, with a message from the
`commit-message` skill that references the spec folder. Checkboxes are the state, so an
interrupted run resumes from them.

Default to sequential. Parallel subagents are for tasks in the same stage whose file lists
do not intersect. A subagent starts with none of this context: give it the spec folder's
absolute path, its own task, and the rule that anything outside its file list comes back to
you unedited. Parallel ones each run in their own worktree, so one task's check never runs
against another's half-written files. That worktree starts from the default branch with tracked
files only. Commit what the branch holds before they start. Put that commit's sha and the install
command in each brief. Use `install` from `.claude/worktree.json` when set, otherwise use the
lockfile's package manager. Apply each returned diff with
`git -C <worktree> diff --cached | git apply` before the stage's Verify step. A host that cannot
give each its own worktree runs them one after another. Each starts per **Delegating** in
`AGENTS.md` as the `oneshot-worker` definition. In [T3 Code](references/t3-code.md) or
[Claude Code](references/claude-code.md), follow the client reference when starting it.

## Deviations

- The plan is wrong in a detail (a file moved, a name differs): fix it and add a one-line
  entry under Deviations in plan.md.
- The plan conflicts with the spec, or reality invalidates a recorded decision: stop,
  present the conflict, wait for the user.
- The plan is silent on something a user will notice (wording, behavior on an error, a
  limit): take it by its tier in **Decisions** in `AGENTS.md`. Build the recommended option
  and add a `decided:` line under Deviations. A stop-list item stops: offer options,
  recommended first.

## Unattended

When `oneshot` runs this skill, a stop the third Deviations rule calls for follows
**Everything after the gate** in `oneshot`. Each decision is recorded as one line with its
reason and its evidence under **Assumptions** in the run log (`.oner/NNN-slug/oneshot.md`, the
file the hook names), and reported at the end when the user might overturn it. That log is the one place assumptions
live, so plan.md gets no copy.

Two things still stop, whatever else is running: a conflict with the spec or a contradicted
decision, as written above, and what `oneshot`'s contract stops on.

Final verification and Report do not run under `oneshot`: its tail runs `green-repo` and the
Verify step on the cleaned diff, and writes the report. After the last stage's Verify and
commit, the lane's next step follows in the same turn. Keep the Preflight baseline in the run
log's **Checks**; the tail still counts a failure as pre-existing only when it also fails on
**Base**.

## Final verification

- Run the full checks relevant to the change (lint, types, tests).
- Start the app and walk spec.md's acceptance criteria, or plan.md's Done when, against
  the running product. When the repository has a project skill named `verify-<app>` under
  `.claude/skills/`, drive the app through its CLI and run `check` on the features
  `list --affected` names, or `check --all` when it prints `unmapped` files. Otherwise use the
  browser/preview tools.
  Take screenshots as proof for the visual ones. When the change reaches a screen a user
  already sees, capture it at the base commit too, at the same width and with the same data,
  and run `design-review` on both, because a check that every number renders says nothing
  about how the screen now looks. Where the host has subagents, `oneshot-qa` on the
  smallest model runs the acceptance criteria on both commits as the user would, with its
  captures in a scratch folder. A `Not approve` leaves those criteria unverified in the report.

## Report

Length follows the result, per **Talking to me** in `AGENTS.md`. The outcome and the spec
folder's path take one line. Add one line for each deviation the user might overturn and each
thing that waits on them, and each **Guard** line. When any of these is there, add the proof
line too, with the check output the outcome rests on. The Deviations section is up to date.
The PR description is written with the pr skill when the user asks.
