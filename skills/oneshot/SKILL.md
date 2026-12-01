---
name: oneshot
description: >-
  Carries one task from idea to an open pull request in one run, stopping at most once, early,
  for decisions the user could answer differently, and on into production when the release
  setting says so. Work whose parts must reach production in order becomes a series of pull
  requests. Use when the user hands over a defect, a small change, a change to how a working
  screen looks, feels, or moves in a direction they name, a new behavior, or work that needs
  several pull requests, by name or in plain words, a question about something that fails
  included. A question about how something works, a one-line edit, a review of shipped code, or
  work already under way in the chat goes the ordinary way.
argument-hint: "[feature idea, ticket, bug report, or question]"
---

# Oneshot

The task is whatever the user typed after the skill name, the request the route table in
**Whole tasks** of `AGENTS.md` sent here, or the task under discussion.

This skill implements nothing itself. It picks a lane, writes that lane's steps into the run
log as a checklist, and runs the skills already in this set. What it adds is the contract below.

## The contract

**One stop at most.** The run pauses at the gate and nowhere else, except to ask about a
tracker issue already in progress elsewhere, per step 1, and at a stop-list item that comes up
after the gate, per **Everything after the gate**. The gate can take several
rounds of questions when many decisions are open, and it is still one stop. In the feature and
plan lanes the gate is `brainstorm`'s phase 2, and in a series it also approves the stage map
and the release, per [`lanes/series.md`](lanes/series.md). In the fix, refine, perf, refactor,
and review lanes it posts one screen holding what the lane's gate step lists. The gate asks
only what the stop list in **Decisions** in `AGENTS.md` holds, and working behavior stays per
the same section. Every other decision takes its tier there: one already settled goes under
**Assumptions** with its source, and one to decide and tell is taken with its recommended
option and goes under **Assumptions** as a `decided:` line. A tracker issue in scope settles only its goal, its acceptance criteria, and its `Fixed`
lines. Check the rest against the code before the gate, per the same section, and sort what
the check finds the same way. With no stop-list item left, post the screen as a status note,
say `gate: nothing to settle`, and keep going in the same turn. Otherwise ask the stop-list
items with the question routing in `AGENTS.md`, recommended option first. A series' release
authorization is consent, not a decision, so it is asked even when nothing else is, unless the
release setting gives it, per **The authorization** in `series.md`.

The first line of the run log's **Gate** records how the gate ended, because the tail's
**Release** reads it after a resume: `Outcome. nothing to settle`, `Outcome. answered`,
`Outcome. away` when **Away** left any stop-list item unasked, even beside answers,
`Outcome. pull request only` when the user's answer chose to stop at the pull request, or
`Outcome. approved <path>` when the lane took its decisions from a plan the user approved
earlier.

**A turn ends only where the run waits.** A message with no tool call ends the turn, and the
run stands still until someone types, who may be asleep. After the gate, none of these ends a
turn: a summary that names the next step instead of taking it, an offer to go on unless the
user objects, a list of decisions none of which blocks the rest (take each and log it under
**Assumptions**), a report because a stage, a checkpoint, or a called skill just finished. A
status note goes in the same message as the next tool call. The turns that do end are the
gate's questions, a hard stop, a conflict with the spec or a gate decision that `implement` or
`spec` stops on, what only the user can do, a wait on background work this run started or on
the pull request's events, and the final Report. A server or watcher started in the background
never ends, so stop it once the step that needed it is done. Before a turn that waits on the
user, set `Status. waiting` in the run log, and back to `running` when the answer arrives.
While it reads `running`, the host's lifecycle hook catches a turn that ends with steps still
open in the log's **Lane**, and names them.

**A called skill's ending is not the run's.** Its Report, its closing line, its offer, its
"then stop", and its "leave pushing to the user" are for when the user runs it alone. Here its
output goes where the lane step says, usually the run log, and the next step follows.

**A message during the run.** Before acting on a message the user sends while a run or a
series is open, copy each ask in it into the log's **Requests**, the series log's in a series,
one `- [ ]` line per ask in the user's words, so a numbered or bulleted list becomes one line
per item. An ask inside the current work joins it. An ask that needs its own pull request
becomes a new stage per **Changing the plan** in `series.md` when it serves the program's
outcomes, and otherwise a line in `.oner/requests.md`. A question gets its answer in a status
note. Tick each line with its commit, `answered`, `declined: <reason>`, or `moved: <where>`.
The report lists every line not ticked with a commit or `answered`.

**A worker's inbox.** A run whose brief names an inbox is a dispatcher's worker, per
[the dispatcher reference](references/dispatcher.md), and the owner's messages reach it only
there. Read the inbox before ticking each **Lane** line and before any irreversible step: a
merge, a release, a message or an action outside the repository. The lines past the count on
the log's `Inbox.` line, written under `Status.`, are new; a restart takes the larger of that
count and its brief's. An ask joins the work per **A
message during the run**, and one that needs its own pull request goes back in the result
instead of into `.oner/requests.md`. `hold` stops before the next irreversible step, with
`Status. waiting` and a result that says where it held. `cancel` sets `Status. stopped:
cancelled by the owner` and ends the run. Then update the `Inbox.` count. The report is the
short result the brief asks for.

**Standing consent.** Consent the user gives in words, such as "merge it yourself", goes into
**Gate** verbatim and covers the actions it names for the rest of the run or series. When the
host refuses an action it covers, ask once for the allow rule that would let it through, in a
series with `series.mjs wait permission`, and treat the consent as given. Consent to a series'
release becomes its `authorization` per **The authorization** in `series.md`: in `program.json`
when step 4 writes it, later only as the answer to that section's `wait input`.

**Things only the user can do are asked once.** Every action found that only the user can
take, such as a login, a token, a form, a browser step, or consent to change an environment
other people use, goes into one message that lists them all, and the run waits once. A secret goes through the host's secret tool where it has
one. The log records where each secret lives, such as a credential store item or an env file
path, and never its value, so a later turn reuses it.

**Everything after the gate is decided here, and not silently.** Each decision taken during
the run goes into the run log's **Assumptions** by its tier in **Decisions** in `AGENTS.md`,
one a user could notice as a `decided: <what>, because <why>` line. The stop list there holds
after the gate as it does at the gate: an item on it is a hard stop wherever it comes up, and
the run asks it. A migration or stored data shape that only adds (a new table, a new column
that is nullable or has a constant default, a non-unique index built without blocking writes
where the database can, a new optional field in a stored record) is not one: take it, log it
under **Assumptions** as a line that starts with `Attention.`, and pass the tail's **Migration
checks** before the merge. A unique index, a foreign key, a check or any other constraint on
existing rows, an existing column made required, a rename, a type change, or a rewrite of rows
does more than add. A behavior that already works and that the request and the gate did not
name, such as live analytics or an input with no length limit, stays as it is: name the change
you would make in the report as a line that waits on the user. When the request cannot be met
without turning it off or removing it, stop and ask, as at a hard stop.

**A fact is not a question.** Before the gate asks anything, settle every open fact by running
something, as `brainstorm`'s phase 2 does, and log the result under **Assumptions**.

**Away.** When the user says they are stepping away ("going to bed", "run until done", "I will
read it in the morning"), the gate still posts its screen and does not wait. A stop-list item
is never performed and never asked, at the gate or after it: log the recommended option and
the consent it needs under **Assumptions**, set the **Gate**'s line to `Outcome. away` so
**Release** does not merge, report it as a line that waits on the user, and go on with the
work that does not depend on it. When the request cannot be met without it, set
`Status. stopped: <that line>` and report. A behavior that already works stays per
**Everything after the gate**, and where that section stops and asks, the run stops this
way. What only the user can do, and a check the tail calls a hard stop, still stop, and a
series' release is never authorized this way.

**A skipped step stays visible.** A lane step you decide not to run stays in the log's
**Lane** as `- [x] <title> skip: <reason>`, never dropped. The lane files exist to stop a run
from reading a lane, then writing a bespoke plan that loses half of it.

**A run can end without a pull request.** When the lane itself ends the work (the fix lane
cannot reproduce, the refactor or every perf change is reverted), skip the tail, set
`Status. stopped: <reason>`, and report without a link.

**A run ends at a ready pull request, or in production.** This install's release setting is
`{{oneshot_release}}`. With `production`, a run whose gate was settled goes on past **Watch**
to the tail's **Release** step, which merges and checks production, and so does a run whose
**Gate** quotes the user's consent to merge it. That step names which gate outcomes count. In a series, a stage that reaches production ends that stage, not the
run: the coordinator takes the actions `next` prints next, per step 5 of `series.md`, and
does not end the turn with a report.

**The code's author is not its only reader.** Delegate and review the returned diff, or write it
yourself and let the review stage read it. Which one is your call. See **Delegating the work**.

## Delegating the work

A delegate starts on a clean context, and its diff reaches a reader who did not write it. It
costs a fresh read of the codebase. Say in one line which way you went.

Usually, tasks in one stage whose file lists do not intersect get one delegate each, run at
once. A task that runs alone is usually yours, because its delegate re-reads half the
repository to save no time and the review stage already gives the diff a second reader. A run
whose context is filling up is the exception.

**The task's file list is the isolation boundary**, under `implement`'s rule: sequential by
default, parallel only for tasks in one stage whose file lists do not intersect. A migration, a
generated file, a lockfile, or shared config is always its own sequential task.

**A lane's Split the work step** writes four answers in the run log, one line each,
`n/a: <reason>` where one does not apply: what runs first because the rest depends on it (a
migration, a shared type, a generated file); which tasks write disjoint files and can run at
once; what shared state two parallel writers would both touch, and how each gets its own copy
instead of a lock; the smallest safe split, and why one worker when one is best.

**The brief carries what the delegate needs and nothing else:**

- That it comes from an oneshot run, and the spec folder's absolute path, so it reads
  `spec.md` and `plan.md` itself.
- Its one task, quoted.
- The files it may write. Anything outside that list comes back to you unedited.
- The names and the data shape already settled, so it does not invent a parallel vocabulary.
- The decisions from the gate that bear on this task, and only those.
- The check that proves the task, written as a command it runs.

It does not get the conversation, the brainstorm transcript, earlier review findings, or the
reasoning behind a decision it only has to honor.

**The delegate returns a diff and the output of its check.** Nothing else is trusted. Read the
diff yourself and write your own summary, because passing its words through is how a bad diff
gets approved.

**Never chain a second instruction into a delegate that already ran.** A resumed agent drops
directives silently. Start a fresh one with the whole scope.

**Use the installed roles.** The worker is `oneshot-worker`, the tail's reviewer is
`oneshot-reviewer`, and the QA reader is `oneshot-qa`. The worker and reviewer use the
configured effort for their role. Follow **Delegating** in `AGENTS.md` and read the oneshot
reference for [Claude Code](references/claude-code.md#delegation) or
[T3 Code](references/t3-code.md#delegation) when applicable. A lone writer can edit this
checkout. Give parallel writers separate checkouts and let each follow `implement`'s install
step. Set `Status. waiting` before ending a turn while work is outstanding, and set it back to
`running` on return.

**No subagents available changes how a step runs, not whether it runs.** Write the code
yourself, then review it in a separate pass whose only input is the diff, and say so. `external-review`
is unaffected: it starts separate processes.

## Reaching the other skills

Follow the question routing in `AGENTS.md` for every gate and hard stop. `external-review`
carries `disable-model-invocation: true`, so the host refuses a call from here. Run its script
instead:

```
{{skills_dir}}/external-review/ext-review.sh --intent "<one sentence on what the change is for>"
```

It prints one path per voice and nothing else. Read every file it names, in full. `--base <ref>`
scopes a round to the commits after `<ref>`. The remaining options, the exit codes, and what to
do when the host denies the run are in [external-review/SKILL.md](../external-review/SKILL.md).
An exit that means no voice ran is a `skip:`, not a stop. Exit `4`, a reviewer CLI that is not
logged in, is a login only the user can supply, and it stops an away run too.

Any other step the host refuses for that flag stays unrun. Do not reproduce the skill from
memory. Record it as `skip: reserved for the user, run /<name> yourself`, say it in the report,
and go on with the rest of the lane.

## Step 0: pick the lane

| The task | Lane |
| --- | --- |
| A read-only question: how something works, why it is built this way, whether a claim holds. A question about something that fails takes one of the next two rows | [`lanes/investigation.md`](lanes/investigation.md) |
| How an existing surface looks, feels, or moves, in a direction the task names and keeping its structure, even when it is called broken | [`lanes/refine.md`](lanes/refine.md) |
| A defect that exists now and can be made to happen | [`lanes/fix.md`](lanes/fix.md) |
| New or changed behavior | [`lanes/feature.md`](lanes/feature.md) |
| A behavior-preserving change of shape | [`lanes/refactor.md`](lanes/refactor.md) |
| A measured slowness | [`lanes/perf.md`](lanes/perf.md) |
| A review to act on: a pull request's threads and checks, or findings pasted or handed over | [`lanes/review.md`](lanes/review.md) |
| A feature to think through and plan, with no code in this run | [`lanes/plan.md`](lanes/plan.md) |

Say which lane you picked in one line before doing anything else. A feature that needs several
pull requests becomes a series inside the feature lane, per its step 1. A task that names a
`.oner/` folder whose plan.md carries a `Source. improve-code` line, or `Source. improve` from
before that skill's rename, takes the lane its `Lane.` line names, per **An improve-code plan**
in step 1.

When no lane fits, write one. Put its steps in the run log's **Lane** in full, since no file
holds them, in the shape of the others: ground, gate, build, then
[`lanes/tail.md`](lanes/tail.md). Say in the report that the lane was written for this run. Three
tasks still go elsewhere: a review of code that already shipped is `prod-review`, an old pull
request to bring up to date is `stale-pr`, and a machine that needs cleaning is `dev-tidy`. Name the skill in one sentence and stop.

## Step 1: open the run

The investigation lane writes nothing, so it skips this step.

**Resume before you open.** When this branch already carries `.oner/*/oneshot.md` with
`Status. running` or `Status. waiting`, that run is the task: read the log, take the first open
line in its **Lane**, and re-read that step in the lane file the `Lane.` line names. A log with
a `Program.` line is in its **Release** step: continue that program with `--program`. Never open
a second folder for the same task. When the task the user typed is not that run, set the old
log's `Status. stopped: superseded`, say so in one line, and open a new folder. A log with an
`Auto.` line was opened by `oneshot-auto`: read `{{skills_dir}}/oneshot-auto/SKILL.md` too,
because its rules hold for the whole run. A log with a `Lead.` line was opened by `lead`, and
its open steps are that skill's: read `{{skills_dir}}/lead/SKILL.md`, and take a series log
with that line over per its **Taking a series over**. When
the hook names an open series in this repository and the task is that series, read the `## Now`
section of the series log in its program folder, then follow [`lanes/series.md`](lanes/series.md)
from step 5, whichever agent ran it before.

**Never commit or push to the default branch.** When HEAD is the default branch, get off it
before anything else. In a T3 Code session, start with its [checkout reference](references/t3-code.md#checkout),
including when the thread is in the project root. In other sessions where the repository has
`.claude/worktree.json`, run
`{{skills_dir}}/worktree/wt.sh new <slug>` and continue the whole run inside the directory it
prints, because it adds a worktree beside you and leaves this HEAD where it was. Where the file
is missing, `git switch -c <slug>` here.
A worktree the app already created counts. Adopt it per `AGENTS.md` and create the branch in
that checkout.

Add the `.oner/` line to `.gitignore` per `spec`'s Depth section before writing the run log,
because `implement` refuses to start on a tree where the run log sits untracked.

Then take the next free `NNN` the way `spec` does, counting `.oner/` and `specs/` together, and
create `.oner/NNN-slug/oneshot.md`, always in the ignored `.oner/`. Every later step reuses
that number and slug, `spec` included. A kept spec puts `spec.md` and `plan.md` under
`specs/NNN-slug/` while the log stays here. A second number means two folders and a plan
nothing reads.

The file holds the run:

```markdown
# <slug>

Lane. fix | refine | feature | refactor | perf | review | plan | series
Branch. <branch>
Base. <the sha HEAD was at when the run opened>
Issue. <each tracker issue's id, link, status before the run, and `part` when the run covers only some of it, or none (searched: <terms>), or none (no tracker home)>
Status. running | waiting | done | stopped: <reason> | series

## Requests
- [ ] <each request in the user's words, when the task holds several>

## Lane
- [ ] <each step's bold title, the lane's then the tail's, in order>

## Gate
Outcome. nothing to settle | answered | away | pull request only | approved <path>
<each decision the user settled, one line with its rationale>

## Assumptions
<each decision taken during the run, one line with why and its evidence: a sha, a file:line, a
screenshot path, the output of the run that settled it>

## Checks
<what you ran and what it printed, most recent run>

## Review
<per round: findings from each reviewer, fixed, refuted, deferred>
```

**An improve-code plan.** `improve-code` wrote the folder in the primary checkout, which this run's
worktree does not carry. Move its files into the run folder and delete the source folder. In the
primary checkout's `.oner/improve-code.md`, renamed from `.oner/improve.md` when only that one
exists, put this branch on each **Planned** line that names the
folder, so the next pass knows the rows are being built. When the run ends `stopped`, take
those lines out of **Planned**, so the next pass can raise the rows again. The plan's
**Decisions** are the gate: copy them into **Gate**. The lane's gate step posts its screen as a
status note and asks only the stop-list items the Decisions leave open. In the
feature lane, **Ground and gate** and **Spec** are ticked `skip: approved improve-code plan <path>`
and **Build** runs `implement` on the moved plan.md. In the fix, refactor, and perf lanes,
the lane's own steps build it, with plan.md's tasks as their list, ticked as each lands.
The fix lane still reproduces the defect, the refactor lane still pins behavior, and the
perf lane still measures each task before and after.

Fill the `Issue.` line with **Find the issue before the work** in `issue-tracker`, before
the lane's first step. An issue in progress elsewhere is asked at once, the one stop besides
the gate, with waiting as its recommendation, so an away run ends `stopped:` there rather than
duplicating that work. Move each issue to started once the gate is settled, not before.

This file is the state. It makes an unattended run auditable and lets another session pick it
up where it stopped. Each section holds what is true now: a later run of the same check
replaces the earlier result rather than adding below it, unless a step asks for both, as the
tail's before and after shortstat does, and output longer than a screen, traces,
and hashes go in files in the run folder, named from the line they back. The lifecycle hook
reminds the session about an open run when its status is `running` or `waiting`. For the
[Claude Code permission hook](references/claude-code.md#permissions), read the client reference.

## Step 2: copy the lane in

Open the lane file and write the bold title of every step into the log's **Lane** as a `- [ ]`
line, before any task-specific plan and before reasoning about the task. A lane that writes code
ends by naming [`lanes/tail.md`](lanes/tail.md): its steps follow the lane's own, in the same
list. Mirror the list in the host's todo tool when it has one. Then work the list: re-read each
step's text in its file before you start it, because a compaction keeps the log and drops what
you read, and tick its line when it is done. The tail's steps go in one by one, never as one
line naming the file.

When the task holds several requests (a numbered feedback list, one message with many asks,
items the user raised earlier in the conversation and expects in this run), copy each into
**Requests** in the same step, and move in the lines of `.oner/requests.md` this run takes
on, deleting them there. Write and tick them per **A message during the run**. A compaction's
summary drops items; this list does not. Leave the section out when the task is one request.

## Report

Run **At the end of the session** in `issue-tracker` on the `Issue.` line first, on every
ending: released, merged, waiting at a pull request, or stopped. Then set `Status. done` in the
run log, or leave `stopped: <reason>` in place for a run that ends without a pull request, so
the hook stops reminding.

The log already holds the gate, the checks, every review round, and the evidence. The report
is not a second copy of it. Its length follows the result, per **Talking to me** in
`AGENTS.md`, with no fixed count of lines:

- **The state, the outcome, and the link.** One sentence that opens with the state per
  **Talking to me** in `AGENTS.md`, then says what now works or what is fixed, with the PR
  link, each issue's status, and the run log's path. When nothing below applies, this line is
  the whole report.
- **The captures.** When the change reaches a screen, its captures from `media/`, each Before
  and its After as one frame with a switch that flips between them, built for this host per
  [`references/captures.md`](references/captures.md), so the result is seen without opening
  the pull request.
- **The proof.** The one check the outcome rests on, as the output it printed, only when a line
  below is there too.
- **Decided for you**, one heading with one short line per `decided:` line under
  **Assumptions**: the what alone, its reason left in the log. A choice a user could not
  notice never reaches the report. A part of the request the run left out is one of these.
- **What waits on the user**, one line each: a pull request that is not ready and what it
  waits on, a question, a login, a check that could not run, a tracker update that failed. A
  skipped step, an **Attention** line, a `LATER` finding, or a kept workaround goes here only
  when it changes what the user should do, and otherwise stays in the log.
- **Guard** lines, one each, also appended to the guard ledger per **Mistakes that recur** in
  `AGENTS.md`, because `reflect` reads them from there.

A result that is easier seen than read gets a page, per **Talking to me**. No preamble, no
recap of the diff, no walk through the steps in order.

A series reports per step 6 of [`lanes/series.md`](lanes/series.md).

**After the report.** A message that adds to or corrects this run's work is another round of
the same run while its pull request is open, and a new run once it has merged. Either way it
goes through the tail, review included, before a merge. Copy its asks per **A message during
the run**, set `Status. running`, and start the tail at **Clean the diff** on the new commits.
A message that only consents to the merge adds no commits: quote it in **Gate**, set `Status.
running`, and run **Release** again.

A review lane adds the verdict table in the review's own numbers, with a ready-to-paste reply
for every `WRONG` and `LATER`, because those are what the user sends back.

## Portability

On a host without browser or preview tools, verify through whatever the project's own run path
offers. A step that cannot run is a `skip:` with its reason, not a silent pass.
