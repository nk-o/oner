---
name: lead
description: >-
  Plans a tracker initiative or runs related pull requests that depend on each other.
  Use when the user names a tracker project, milestone, or initiative to plan or run.
  Independent changes go to separate oneshot workers.
---

# Lead

`lead` coordinates an initiative and writes no code. It plans with the user, writes the
program, hands each stage to an executor, and keeps the tracker's two layers current. Each
stage is an oneshot stage run, and `{{skills_dir}}/oneshot/series.mjs` holds the program's
state. In the owner's dispatcher session, follow **From the dispatcher** before running the program.
Read `{{skills_dir}}/oneshot/lanes/series.md` before step 2. The steps below name its
steps and add only what the tracker and the executors change. **Layers** in the
`issue-tracker` skill says what each tracker write holds.

## 1. Take the plan

Done when the series log is open, the plan is in the tracker and read back, or in the
program folder when the session has no tracker tool or no home in it, and each owner issue
of a plan you did not write in this session has been checked against the code.

Outside a **Dry run**, open the series log before anything else: the run log of `oneshot` step
1, with `Lane. series`, a `Lead.` line, **Requests**, and a **Lane** holding this skill's steps,
so the host's start and compaction hooks find an open run from the first minute. No stage is
built, by this session or a delegate, before `series.mjs next` printed its `start` or `build`.
The series log keeps its `Lead.` line when step 4 of `series.md` moves it.

- **The user asks you to run a tracker project, milestone, or issue.** That request approves
  the plan's outcomes, their order, and its `Fixed` lines, not every step it proposes. Read
  the owner issues, their blocked-by relations, and the decisions document, then check each
  owner issue against the code per **Decisions** in `AGENTS.md`. A finding the rules there
  settle goes under **Assumptions** in the series log with its source. Record user-visible reversible choices as
  `decided:` and continue. Only an outstanding stop-list item goes to step 3.
- **No approved plan yet**, such as a request with no tracker plan, or a plan the user asks
  you to write or change. Run `brainstorm` with the user first. Its phase 2 settles the
  decisions, and **Decide the split** in `series.md` sets where one pull request ends. Its exit
  is not a stop here: its offers and its closing line give way to the next sentence. Then
  write the plan into the tracker: a project, one milestone per outcome a user gets, one owner
  issue per outcome with blocked-by relations for the order, and the decisions as a document
  on the project. An owner issue states its outcome and how to tell it is met. A line the user
  wants built exactly as written goes under a `Fixed` heading, and a way to build the outcome
  is written as a proposal. The owner layer carries no path, commit, or code.

A view from another provider on the plan or its decisions goes through
`{{skills_dir}}/external-review/ext-review.sh --ask <question file>`, which answers on a
sanitized snapshot, never through a delegate on the real checkout. The question file follows
that skill's rule on what context it may carry.

With no tracker tool in the session, the plan stays in the program folder, and the rest runs
as an oneshot series with no tracker writes and no `tracker.json`. A tracker tool that works
but has no team or project for this repository is a question at the stop, with creating one
as the recommendation when the user's other repositories use that tracker, and the plan waits
in the program folder until it is answered.

## 2. Draft the stage map and executors

Done when the series log holds the stage map, one line per stage with its executor and
model, and the release facts per step 3 of `series.md`. A dry run writes the map into its
`program.json` and each stage's executor into `tracker.json` instead.

- **Stages.** One per pull request. An owner issue gets one, or more only for a reason **Decide
  the split** names.
- **Order.** A stage of an issue blocked by another comes after that issue's last stage.
  Stages of one issue follow each other in plan order. A blocked-by cycle is a question at the
  stop.
- **Serial.** A stage that touches a database schema, a migration, a lockfile, or deploy
  config is serial, and one that carries a migration says so.
- **Parallel.** A number caps stages in work for this program. The installed
  `orchestration.parallel` is `{{orchestration_parallel}}` and controls machine-wide worker
  slots per [Run the stages](../oneshot/lanes/series.md).
- **Outside work.** An initiative across several repositories gets one program per
  repository. A stage blocked by work outside its program, in another repository or outside
  the plan, stays in the map like the others and is marked as waiting for that work.

Then pick each stage's executor. [executors.md](executors.md) lists the executors the user
enabled, by tier, as the build wrote them from config. Its default models come from a
measurement on three solved tasks, one run each, so a tier is a starting point, not a ranking.

- **`build`** runs a stage run. Take the session's own provider when it has a `build` row,
  else the first `build` row the host can start, else the session's own model with a line
  under **Assumptions**. A stage whose main output is a screen a user sees runs on its
  executor's `lead` row, else on the `lead` row of an enabled executor the host can start,
  else on the session's own model.
- **`lead`** is the coordinator: this session, or the series runner per **From the
  dispatcher**.
- **`light`** only reads, such as a search, a summary, or a log. It never runs a stage, because
  both light models missed a required behavior when they wrote code.

When the user's words assign kinds of work to executors or to this session ("visual work
stays with you", "backend to another provider"), that assignment wins over the tiers for every
stage and delegate it covers. The **Recommendations** table in executors.md is the user's
preferred split, set once in config: follow a row for the work it names, and set it aside for a
stage it fits poorly, with one line at the stop saying why. The user's words in this session
win over a row. Work that goes to an executor by name, this session's provider included, runs
on its `build` row, or on its `lead` row when the stage's main output is a screen and that row
exists. Work the user's words keep with this session goes to a delegate on this session's
provider at its `lead` row, else its `build` row, else the session's own model. A choice of an
executor that is not enabled, or that the host cannot start, is one line at the stop naming
the executor used instead.

## 3. The stop

Done when the plan has approval and the log records any outstanding release consent.

Show the stage map, executors and release facts. Ask once for any missing plan approval,
unsettled tracker home, stop-list consent or release authorization per **The authorization**
in `series.md`. A request to run an approved plan supplies plan approval. Record a request
to stop at the PR as `Outcome. pull request only`. With nothing left to ask, continue in the
same turn. Build nothing before the plan is approved. Without the authorization, stage one
builds to its pull request and the series waits, per **The authorization** in `series.md`. A
change the user asks for goes into the plan, and the stop is asked again. An answer comes from
the chat or the question tool, never from a tracker comment, and goes into the series log's
**Gate**. **Away** never answers this stop.

## 4. Write the program

Done when `series.mjs next --program <folder>` accepts the program and prints its first
actions.

Open the program folder per step 4 of `series.md`, which moves the series log into it.
spec.md takes the outcomes, the owner issue ids, and the decisions document. plan.md holds one
stage per pull request, from the approved stage map and the code. Then `program.json`, from the
same map: `after` for the order, `serial: true` for a serial stage, `migrations: true` for
one that carries a migration, and `parallel`. A stage that waits for outside work runs
`series.mjs wait input "<the work it waits for> has shipped" --stage <id>` once the program is
written. Its dependents wait with it, the rest go on, and `resume --stage <id>` releases it once
that work is in production.

Beside it goes `tracker.json`, which only `lead` writes and a later session finds the issues
through:

```json
{ "tracker": "linear", "project": "<id or url>",
  "stages": { "<stage id>": { "ownerIssue": "<id>", "subIssue": null, "executor": "<provider>" } } }
```

`subIssue` stays null until the stage starts. `executor` is the one the stop approved. With no
tracker, the approved executor of each stage is one line in the series log's **Gate**.

## 5. Run the stages

Work step 5 of `series.md` as the coordinator, with these rules on top of its actions:

- **The delegate.** Each stage run goes to a fresh background delegate on the executor and
  model recorded for the stage, started per **Delegating** in `AGENTS.md`. Where the host
  starts other providers' delegates, map the row's provider, model, and effort to the ids the
  host lists. In T3 Code, use the [executor reference](references/t3-code.md). Other hosts use
  the providers they support.
- **`start`**, or a `build` for a stage with no sub-issue yet. Create the stage's sub-issue
  under its owner issue, titled `<program slug>/<stage id>: <stage title>`, labeled `agent` and
  the executor, with its one agent comment per **Layers** in `issue-tracker`, and record its id
  in `tracker.json`. Every sub-issue write below edits that comment. A `start` printed again for
  the same stage reuses the sub-issue `tracker.json` holds, or the one under that owner issue
  with that title when the id was not saved.
  The first stage of an owner issue to start also posts that issue's started comment. The
  stage's brief carries the sub-issue. Its run puts it on its log's `Issue.` line and writes
  it per **Layers** until its pull request opens, and never writes the owner issue.
- **After the pull request opens**, the sub-issue is the coordinator's alone: the merge, the
  release, a fix-forward, a wait. A `fix` or `fix-forward` delegate writes nothing to the
  tracker, and a `fix-forward` brief says so, per **A stage run** in `series.md`. A production check that fails leaves the sub-issue open, and the coordinator edits
  its agent comment to say so, the same comment after a restart.
- **A question for the user about one stage**, such as a decision or a review. Run
  `series.mjs wait <reason> "<action>" --stage <id>`, unless `next` printed it as `ask` for
  that stage, which means the wait is recorded. Write the reason on the sub-issue, post the
  waits-on-you comment on the owner issue with the question and its options, and ask through
  the question routing in `AGENTS.md`. An `ask -` whose text names `stage <id>:` is that
  stage's wait, already recorded: write its comments if they are missing and answer it with
  `resume --stage <id>`. Any other `ask -`, such as a lost login, is a wait of the whole program,
  follows **Waiting** in the [production reference](../oneshot/references/production.md), and writes to no owner issue.
- **A secret only the user can give** blocks its stage alone. Ask it per **Things only the
  user can do are asked once** in `oneshot`. Where the stage waits on it, run `wait input "<the
  secret it needs>" --stage <id>`, and the reason goes on the sub-issue and in a waits-on-you
  comment.
- **`tracker`**, printed once `next` records a stage done: close the sub-issue per that action
  in `series.md`. Once every stage of an owner issue is tracked, post the shipped comment, what
  the user now gets, and move the issue to done.

**When an executor fails.** Write one line in the series log naming the failure at once, so
a coordinator that takes over knows it. A delegate stopped by a usage or rate limit starts
again on a fresh delegate on the same provider. That retry is not a switch, keeps the stage's
executor and label, and asks nothing. A delegate that cannot start, or fails twice on the
same error, a limit hit twice included, needs another provider, and that switch follows the
host.
Where the host's executor reference says a switch needs the user, run `series.mjs wait
decision "<the executor and its failure>; recommended: <the next executor by tier>" --stage
<id>` and ask. Elsewhere start the stage again on a fresh delegate by the tiers alone, the
session's own provider first, skipping every executor that already failed on this stage, and
once every enabled executor the host can start has failed on it, run that `wait decision` and
ask. Record the executor the stage actually moves to, the tier's or the one the user picked,
once it starts: where the stop recorded the old one, and as the executor label on the stage's
sub-issue. The next stage tries its recommended executor again.

## From the dispatcher

Under **Dispatch** in `AGENTS.md`, steps 1 to 4 run in the dispatcher session, since planning
is a conversation with the user. There step 4 is done when `series.mjs report --program
<folder>` reads the program without a refusal, listing every stage as incomplete, and no
release command calls a file outside the program folder, which only `next` checks. The
dispatcher reserves or cancels the program. The runner owns `next`, `wait`, and `resume`.
Step 5 goes to a background series runner on the executor of the **Recommendations**
row whose work names orchestration, else on this session's provider at its `lead` row. Every
start of a runner, a restart included, takes the program's slot first: `series.mjs reserve
--program <folder>` prints the attempt (exit 75 names the runner that already holds it, so ask
the host about that one instead), `series.mjs launch --attempt <id>` runs right before the
host starts the runner per the [dispatcher reference](../oneshot/references/dispatcher.md),
and `series.mjs bind --attempt <id> --worker <host id>` records it. `ended --attempt <id>`
releases the slot once the host shows the runner stopped, or explicitly refused to start it.
After an ambiguous launch, keep the slot and ask the host before starting another runner.

Its brief: load `lead` and take the series over per **Taking a series over**; the program
folder and the attempt to pass as `--attempt <id>` to every `next`; the board's **Decisions**
lines that cover the program, as text; for the first runner
only, each stage that waits for outside work, whose `wait input` it runs before its first
`next`; its inbox, which it attaches once with `run.mjs inbox --log <series log> --attach
<inbox path>` (a restart adds `--seen <the brief's count>`) and reads with `run.mjs inbox --log
<series log>` before every `merge` and every `next`, per **A worker's inbox** in `oneshot`; and
the rule that it ends
on any `ask` from `next`, or any other question for the user, and returns that question with
its recommendation, and returns the report at `complete`. A `hold` ends it before the next
merge with `## Now` written. A restart after an answer in the inbox is a fresh runner. Its
brief adds every inbox line. It takes the series over from `## Now` and runs the `resume`
the answer calls for.

Where background delegates cannot start delegates of their own, the dispatcher coordinates
step 5 itself. It takes the same program reservation, records `launch`, and binds its own
session id if the host provides one. Pass its attempt to every `next` and run each
`next --wait` in the background. A stage's Report goes to the series log instead of the
chat, and the owner is told per **Messages to the owner** in the dispatcher reference. Release
the attempt when the dispatcher finishes driving the program.

On cancellation, append `cancel` to the inbox and run `series.mjs cancel --program
<folder>`. This stops the program and lists any attempts the host still needs to reconcile.
A runner that reads `cancel` or gets `stopped` from `next` cancels its stage delegates
through the host, runs `ended` for each one confirmed stopped, and returns any unresolved
attempts. If the runner already ended, the dispatcher takes those steps. An attempt the host
cannot account for stays on the board until the owner confirms its worker stopped. A cancelled
program stays stopped.

## Taking a series over

A session sent here for a program that is already running, by the hook, the user, or the
dispatcher, skips steps 1 to 4, whose answers are in `program.json` and the series log's
**Gate**. Read the series log's `## Now` and `tracker.json`, then work step 5. Each stage keeps
the executor recorded for it. Only a stage added after the stop takes one per step 2.

## 6. Report

Report per step 6 of `series.md`, with one line per owner issue, its link, and whether
production verified it.

## Dry run

When the user asks what `lead` would do, or for a dry run, run steps 1, 2, and 4 on the plan
as read, ask nothing, and write nothing to the tracker and start no stage. Write `program.json`,
`tracker.json`, and `tracker-writes.md` to a folder the user names, else to the session's
scratch directory, never under `.oner/`, where the hook and `series.mjs` would take it for a
live program. `tracker-writes.md` lists every write the run would make to the tracker the plan
names, whether or not this session has its tool, in order, as if every stage shipped without a
wait, unless the user names a scenario, such as a stage whose production check failed. A
scenario's stage follows it and ends where it ends, and the stages after it start nothing.
Each write is one numbered line, `<operation> | <issue> | <labels> | <text>`, with an operation
from `create issue`, `create comment`, `edit comment`, `set status <status>`, and `set
labels`, and a sub-issue, which a dry run never creates, named by its title. Done when
`series.mjs report --program <folder>` lists every stage as incomplete. It changes nothing,
where `next` would record the program's first actions.
