---
name: oneshot
description: >-
  Runs the default implementation workflow for a defect, feature, named visual change,
  refactor, performance fix, or performance goal. Picks a lane and carries the work through checks and review
  to a ready pull request or the configured release. Use for failure reports, including
  questions about a failure. Explanations and one-line edits stay in the current session.
argument-hint: "[feature idea, ticket, bug report, or question]"
---

# Oneshot

If your brief assigns one plan task, QA pass, or review within a parent's run, apply its
**Finish check** below and return the assignment's evidence or blocker. The parent advances its run
and starts any further delegation or review.

Resume an open run on this branch from its log. Run a dispatcher brief or a series stage
brief in this checkout. Otherwise, in the owner's Claude Code or T3 Code session, follow
[the dispatcher reference](references/dispatcher.md). Everywhere else run the lane here.

`run.mjs` in this skill's folder keeps the run log. Call it by absolute path,
`{{skills_dir}}/oneshot/run.mjs`, from inside the checkout: `open` starts a run, `next` prints
the next step with its full text, `done "<title>"` ticks it (`--skip "<reason>"` for a step
you decide not to run), `reopen "<title>"` opens it and every step after it again, `lane`
switches the lane, and `request`, `decide`, `inbox`, and `status` write the rest. It refuses a
step out of order and a `done` status with lines still open. Each write saves a revision of the run folder in local history. Both the live files and
history outlive the checkout; a final `status` archives the run.

In a checkout with workspace rules, `open`, `next`, and `done` first bring in the
team's projects and rules for this repository and print what changed since the last step. When
one refuses over a changed mandatory rule or a field with two versions, settle it per [the
team workspace](references/team.md) before anything else. A run with a `Team task.` line works
only while its attempt holds the task; when a step refuses because it no longer does, stop the
run per [Attempts and handoff](references/team.md#attempts-and-handoff). For checkout selection
and sessions without a start hook, use [workspace context](references/team.md#what-an-agent-reads).

## The contract

**Gate.** Settle the run's decisions with the tiers in **Decisions** in `AGENTS.md`: find the
facts, take each choice a user could notice off the stop list with `run.mjs decide`, and ask
only for outstanding consent or something only the user can supply. Feature and plan lanes
use `brainstorm`'s phase 2, and a series adds its stage map and release authorization per
[`lanes/series.md`](lanes/series.md). Otherwise show the lane's gate as a status note per
**Talking to me** in `AGENTS.md`: what you found and what you will change, in the product's
terms, with the `file:line`s and evidence left in the log. With no question left, continue in
the same turn.

The first line of **Gate** records how it ended, because **Release** reads it after a resume:
`Outcome. nothing to settle`, `answered`, `away` (when **Away** left a stop-list item unasked),
`pull request only` (the user chose to stop there), or `approved <path>` (the decisions came
from a plan the user approved earlier).

**When a turn ends.** A message with no tool call ends the turn, and the run stands still
until someone types. After the gate a turn ends only at: the gate's questions, a hard stop, a
conflict with the spec or a gate decision, what only the user can do, a wait on background
work this run started or on the pull request's events, and the final Report. A summary that
names the next step instead of taking it, an offer to continue, a list of decisions none of
which blocks the rest, and a finished stage or called skill all continue in the same turn,
with any status note in the message that carries the next tool call. Before a turn that waits
on the user, run `run.mjs status waiting`, and `status running` when the answer arrives. A
server or watcher this run started in the background is stopped once its step is done.

**After a called skill finishes.** Its report, closing line, offer, or "then stop" is for when
the user runs it alone. Here its output goes where the lane step says, usually the run log,
and the next step follows.

**A message during the run.** Before acting on it, add each ask with `run.mjs request "<the
user's words>"`, one per item of a list. An ask inside the current work joins it. One that needs
its own pull request becomes a new stage per **Changing the plan** in `series.md` when it serves
the program, and otherwise a line in the project state directory’s `requests.md`. A question gets its answer in a
status note. Tick each with `run.mjs request --tick <n> "<commit | answered | declined: why |
moved: where>"`.

**A worker's inbox.** A dispatcher worker owns the assigned run through its result. Open it
with `--inbox <its path>`. On restart, run `inbox --seen <the brief's count>` to record its mail.
Apply outstanding requests from the log. The restart go-ahead clears the earlier hold.
`next` and `done` read new inbox lines. Within a step, run `run.mjs inbox`
before starting another optional investigation or evaluation, and before an irreversible step
or an action outside the repository. Act on `Inbox:` lines before continuing.

- `finish` or `Finish: required work only.` applies through the end of the run, including a
  restart. Keep approved stages, required checks, review, fixes and authorized release. End
  optional work at the next safe point. Start no extra probes, evaluations or reviews.
  Honor holds and explicit stops first. Tick the request with the actual result.
- `hold` stops before the next irreversible step with `status waiting` and a result that says
  where it held. `cancel` ends the run with `status stopped "cancelled by the owner"`.
- Other recorded asks join this run and are ticked per **A message during the run**. If an ask
  needs its own pull request, tick it `moved: result` and return it in the short result.

**Finish check.** From the first launch, give every local delegate, including QA and reviewers,
this instruction with the dispatcher's worker log as an absolute path. Keep private paths
out of external review. In a series use the
coordinator's log. Pass the same instruction unchanged through every level and restart.

> Run `{{skills_dir}}/oneshot/run.mjs inbox --check --log "<root log>"` on entry, on resume,
> between cases, before any optional probe, review or delegation and before returning.
> On finish, end optional work safely and complete only the required assignment. On a read
> failure, skip optional work and report the gap. Pass this instruction to every child.
> Report who observed finish and any child whose receipt is unknown.

The check reads the root inbox even while parents wait. Only its owner consumes mail.
Include a known finish in the brief even when the child cannot read the log. When finish
arrives, [reach active delegates](references/dispatcher.md#the-inbox) and check again on
return from a wait. A check for finish grants no permission to proceed past a hold or stop.

**Standing consent.** Consent the user gives in words, such as "merge it yourself", goes into
**Gate** verbatim and covers the actions it names for the rest of the run or series. When the
host refuses a covered action, continue the independent work and wait on the user for the
allow rule or credential the host requires (in a series, `series.mjs wait permission`).
Consent to a series' release becomes its `authorization` per **The authorization** in
`series.md`.

**Things only the user can do are asked once.** Every login, token, form, browser step, or
consent to change an environment other people use goes into one message, and the run waits
once. A secret goes through the host's secret tool where it has one. The log records where
each secret lives, never its value.

**Decisions after the gate** follow **Decisions** in `AGENTS.md` unchanged: a choice a user
could notice is a `run.mjs decide` line, and a stop-list item stops wherever it comes up. A
migration or stored shape that only adds, as the tail's **Migration checks** define it, is taken
with an `Attention.` line and passes those checks before the merge.

**Away.** When the user says they are stepping away ("going to bed", "run until done"), the
gate posts its screen and does not wait. A stop-list item is never performed and never asked:
decide the recommended option, note the consent it needs, set `Outcome. away` so **Release**
does not merge, and go on with the work that does not depend on it. When the request cannot be
met without it, `status stopped "<that item>"` and report. What only the user can do, a check
the tail calls a hard stop, and a series' release still stop.

**A run ends at a ready pull request, or in production.** This install's release setting is
`{{oneshot_release}}`. With `production`, a settled gate, or a **Gate** that quotes consent to
merge, goes on to the tail's **Release**. In a series, a stage that reaches production ends that
stage, and the coordinator takes the next actions per step 5 of `series.md`. When the lane
itself ends the work (the fix cannot reproduce, every perf change is reverted), skip the tail,
`status stopped "<reason>"`, and report without a link.

## Delegating the work

A delegate starts on a clean context and re-reads the codebase, and its diff reaches a reader
who did not write it. That pays when tasks in one stage write files that do not intersect and
can run at once. A task that runs alone is usually yours, since the review already gives the
diff a second reader, unless your context is filling up. Without subagents, write it yourself.

**A lane's Split the work step** logs one line: the split and why, or `one worker: <why>`.
What the rest depends on, such as a migration, a shared type, or a generated file, runs first
as its own task. Two parallel tasks that would touch the same state each get their own copy
instead of a lock.

**The brief** includes the **Finish check** when dispatched. It names the oneshot run, the
spec folder's absolute path, its one task quoted, the files it may write, the names and data
shape already settled, the gate
decisions that bear on the task, and the check that proves it as a command. Not the
conversation, the brainstorm, earlier findings, or the reasoning behind a decision it only has
to honor. Read the returned evidence and make the next decision in this run. A fix after the
delegate finished goes to a fresh delegate with the whole scope.

The roles are `oneshot-worker` for a task, `oneshot-reviewer` for the tail's review, and
`oneshot-qa` for its QA pass, on the executor **Delegating** in `AGENTS.md` picks. Read the
oneshot reference for [Claude Code](references/claude-code.md#delegation) or
[T3 Code](references/t3-code.md#delegation) when it applies. Parallel writers get separate
checkouts and follow `implement`'s install step. Run `status waiting` before ending a turn on
outstanding work.

## Reaching the other skills

Follow the question routing in `AGENTS.md` for every gate and hard stop. `external-review` is
user-invoked, so run its script instead:

```
{{skills_dir}}/external-review/ext-review.sh --intent "<one sentence on what the change is for>"
```

It prints one path per voice. Read every file it names in full. `--base <ref>` scopes a round
to the commits after `<ref>`. Options, exit codes, and a host that denies the run are in
[external-review/SKILL.md](../external-review/SKILL.md). An exit where no voice ran is a skip,
not a stop. Exit `4`, a reviewer CLI that is not logged in, is a login only the user can supply,
and it stops an away run too. Any other user-invoked skill stays unrun: skip its step with
`reserved for the user, run /<name> yourself` and say so in the report.

## Step 0: pick the lane

| The task | Lane |
| --- | --- |
| A read-only question: how something works, why it is built this way, whether a claim holds. A question about something that fails takes one of the next two rows | [`lanes/investigation.md`](lanes/investigation.md) |
| How an existing surface looks, feels, or moves, in a direction the task names and keeping its structure, even when it is called broken | [`lanes/refine.md`](lanes/refine.md) |
| A defect that exists now and can be made to happen | [`lanes/fix.md`](lanes/fix.md) |
| New or changed behavior | [`lanes/feature.md`](lanes/feature.md) |
| A behavior-preserving change of shape | [`lanes/refactor.md`](lanes/refactor.md) |
| A measured slowness, or a goal to cut a resource cost (time, bytes, memory, queries) or raise throughput | [`lanes/perf.md`](lanes/perf.md) |
| A review to act on: a pull request's threads and checks, or findings pasted or handed over | [`lanes/review.md`](lanes/review.md) |
| A feature to think through and plan, with no code in this run | [`lanes/plan.md`](lanes/plan.md) |

Use the brief's lane when it fits. In a standalone run, say in one plain sentence what kind of
change you are starting. A feature that needs several pull requests becomes a series inside
the feature lane, per its step 1. A review of shipped code is `prod-review`, an old pull request
to bring up to date is `stale-pr`, and a machine to clean is `dev-tidy`: name the command, such
as `/prod-review`, and stop. Any other task no lane fits gets the closest lane, and the gate
says which steps it skips and why.

## Step 1: open the run

The investigation lane writes nothing, so it skips this step.

**Resume before you open.** `run.mjs next` finds an open run on this branch, and restores it
from the local workspace when this checkout lacks it, such as a fresh clone after the first
was deleted. When it finds one and the task is that run, take the step it prints. A run on
another branch, or a finished one to reopen, is in `{{skills_dir}}/oneshot/workspace.mjs list
--all`, and `workspace.mjs resume --task <id>` brings it back into this checkout. A log with a `Program.` line is in its
**Release** step: continue that program with `--program`. A log with an `Auto.` line finishes
under [its original unattended terms](references/legacy-auto.md). A log with a `Lead.` line
belongs to `lead`: take it over per **Taking a series over** in `{{skills_dir}}/lead/SKILL.md`.
When the hook names an open series and the task is that series, read `## Now` in its series
log and follow [`lanes/series.md`](lanes/series.md) from step 5. When the task is not the open
run, `status stopped "superseded"` on it, say so in one line, and open a new one.

**Get off the default branch.** In T3 Code, follow its [checkout
reference](references/t3-code.md#checkout). Elsewhere, with `.claude/worktree.json`, run
`{{skills_dir}}/worktree/wt.sh new <slug>` and continue in the directory it prints. Without
it, `git switch -c <slug>`. A worktree the app created counts: adopt it per `AGENTS.md` and
create the branch there.

Then `run.mjs open --lane <lane> --slug <slug> --request "<the request, verbatim>"`, one
`--request` per ask when the task holds several, plus each line of `requests.md` this run
takes on (delete it there). It prints the absolute path to `NNN-slug/oneshot.md` in the
project state directory, with the next free number across that directory and kept specs.
Every later step reuses that folder, `spec` included; a kept
spec puts `spec.md` and `plan.md` under `specs/NNN-slug/` while the log stays here. Mirror the
steps in the host's todo tool when it has one.

The log holds the run: the header lines, **Requests**, **Lane**, **Gate**, **Assumptions**
(each decision with its evidence: a sha, a `file:line`, a capture, the output that settled it),
**Checks** (what ran and what it printed), and **Review** (each round's findings and what
became of them). Each section holds what is true now, so a later run of the same check replaces
the earlier result unless a step asks for both. Output longer than a screen goes in a file in
the run folder, named from the line it backs. The hook reminds the session about a run that is
`running` or `waiting`. For the [Claude Code permission hook](references/claude-code.md#permissions),
read the client reference.

Fill the `Issue.` line with **Find the issue before the work** in `issue-tracker` before the
first step. If the issue is in progress elsewhere, recommend waiting and ask before duplicating
the work; an away run stops there. Move each issue to started once the gate is settled.

**An improve-code plan.** A task that names a folder in the project state directory whose plan.md has a `Source.
improve-code` line takes the lane its `Lane.` line names. Move its files from that folder into the run folder and delete the source. In the project state directory’s `improve-code.md`, put this branch on each **Planned** line that names the folder, and take
those lines out if the run ends stopped. Copy the plan's **Decisions** into **Gate**; the gate
step posts its screen and asks only the stop-list items they leave open. In the feature lane,
skip **Ground and gate** and **Spec** as `approved improve-code plan <path>` and build the moved
plan.md. In the fix, refactor, and perf lanes, the lane's own steps build plan.md's tasks, and
still reproduce, pin, or measure as they always do.

## Step 2: work the steps

Run `run.mjs next`, do the step it prints, then `run.mjs done "<title>"`, which prints the next
one. The investigation lane has no log: work its steps from its file and answer. Do the step from the text it prints, not from memory: a compaction keeps the log and drops
what you read. A step you decide not to run is `done "<title>" --skip "<reason>"` and stays
visible.

## Report

Run **At the end of the session** in `issue-tracker` on the `Issue.` line first, on every
ending. Then `run.mjs done "Report"` and `run.mjs status done`, or leave the `stopped` status of
a run that ends without a pull request, and send the reply.

The report is the end-of-work reply in **Talking to me** in `AGENTS.md`, written from the log.
It draws on:

- The outcome with the PR link and each issue's state, and the run log's path only when
  something below points there.
- When the change reaches a screen, its captures from `media/`, each Before and its After as
  one frame with a switch between them, built for this host per
  [`references/captures.md`](references/captures.md).
- The `decided:` lines a user could notice, each said as the choice itself, its reason left in
  the log. A part of the request the run left out is one of these.
- What waits on the user: a pull request that is not ready and on what, a question, a login, a
  check that could not run, a tracker update that failed. A skipped step, an **Attention**
  line, a `LATER` finding, or a kept workaround joins only when it changes what the user should
  do.

**Guard** lines go to the guard ledger per **Mistakes that recur** in `AGENTS.md`, not into the
reply. A series reports per step 6 of [`lanes/series.md`](lanes/series.md). A review lane adds
the verdict table, with a ready-to-paste reply for every `WRONG` and `LATER`.

**After the report.** A message that adds to or corrects this run's work is another round of
the same run while its pull request is open, and a new run once it has merged. Either way it
goes through the tail, review included, before a merge: add its asks with `run.mjs request`,
`status running`, and `reopen "Clean the diff"` to run the tail again on the new commits. A message that
only consents to the merge adds no commits: quote it in **Gate**, `status running`, and
`reopen "Release"`.

On a host without browser or preview tools, verify through the project's own run path. A step
that cannot run is skipped with its reason, never a silent pass.
