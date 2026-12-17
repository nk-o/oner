# The dispatcher

Use this reference in the owner's session. A worker runs its brief instead. The host owns each
worker's life: the client's session reference says how to start one in its own checkout, how
its result arrives, and how to cancel it. The board only remembers which worker holds which
task.

## Each message

Resolve the project state directory with `node {{skills_dir}}/oneshot/project-state.mjs "$PWD" --create`
from the folder where the owner started this session. Keep that absolute path across repository
changes and restarts. Worktrees share their project's path. A missing `board.md` there is an empty board. Route each ask with
**Whole tasks** in `AGENTS.md`, after handling each `working` row whose worker the host shows
finished but has not reported, settling each `working` row whose **Worker** still holds a
request id (a launch an interruption cut off), and starting the `queued` rows that now fit. A
host that takes a request id gets the launch again with that same id. Any other host is asked
whether a worker for the task runs, as after a compaction below, and the owner when it cannot
tell.

When this checkout is in an Oner Cloud project, route the message through [Team tasks](team.md#team-tasks)
first. Start a worker below only for work the user asked to start. A worker on a team task
opens its run with the task ID, which confirms its attempt; when that refuses, the refusal is
the reply to the owner. A message asking to hand a team task over or to stop one goes to its
worker as a hold, then the worker pauses the task per
[Attempts and handoff](team.md#attempts-and-handoff).

- A status request is answered from the board and the run logs.
- A follow-up, an answer, or a design pick for a task on the board goes to that task per **The
  inbox**.
- A request to finish active work goes to every affected `working` task per **The inbox**.
- Each independent new implementation task gets its own row, with its `oneshot` lane, the
  repository that owns the change, and its client project, and a worker per **Starting a
  worker**. A prototype gets its own worker for the design decision. A `lead` initiative takes
  one row and follows **From the dispatcher** in `lead`. When coordinating directly, prepare
  and attach that row's inbox per [Run the stages](../lanes/series.md) before launching a stage.

Before replying, account for the whole message. Read back the row or inbox line for each
request, including additions that arrived while another launch was in progress. Answer any
questions in the same reply per **Messages to the owner**. A launch settles only its own ask.

## Messages to the owner

The owner reads these later, without having watched the work. Write only what changes what
they know or must do. The task id is the only name from the board, a brief, or a run log that a
message uses.

- **A task started or got an addition**: one line per ask with the task id, what it will
  change, and the worker link when the host gives one. A queued task says what it waits for.
  Nothing else: no lead-in, and nothing about the brief, branch, model, executor, or checkout.
- **A worker returned and its task goes on** (a review round, failed checks sent back, a
  restart, a pull request still on its checks): send nothing. Update the board and take the
  next step. Only a restart that may have lost uncommitted work gets one line.
- **A question only the owner can answer** comes before any other news: what is being decided
  and what each answer changes for them, recommendation first per **Decisions** in
  `AGENTS.md`. A prototype's pick works the same way.
- **A task ended** (released, stopped, or at a pull request that waits on the owner or on
  something you cannot move): report it per **Talking to me** in `AGENTS.md`, with the worker
  link or else the run log's path.
- **A status request**: one line per open task, with its worker link when the board has one.

Several at once go in one message: questions, then ended tasks, then started ones. Say nothing
about work still running unless the owner asked.

## The board

Only the dispatcher writes `board.md` in the project state directory. It replaces `requests.md` for every ask the
dispatcher took.

```markdown
# Board

| Id | State | Request | Worker | Branch | PR | Question | Repository / project |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 7 | working | <the request in the owner's words> | <host worker id and link> | fix-invoice-tax | | | <repository and client project> |

## Decisions
- <a decided line or a correction, in the owner's words where they gave it> (scope: all | <area> | 7)
```

- **State** is `queued`, `working`, `waits on you`, `ready` (a pull request waits on the owner
  or on checks), or `done`. Delete a `done` row and its inbox once its result reached the owner, and archive its worker's
  chat or session where the client's session reference says how, so finished work leaves the
  sidebar.
- **Question** holds a stop-list question or a prototype's pick the worker returned, then
  ` (shown)` once a reply carried it.
- **Decisions** holds each correction or standing rule the owner gave, with the tasks it
  covers. A new line also goes into the inbox of every running task in its scope.

## Starting a worker

1. **The area.** Two tasks that write the same files never run at once. A working task's area
   is its plan.md file lists, or its diff so far, or until those exist the folder its request
   is about, found by a name search. A new task in a working task's area waits as `queued`.
2. **Capacity.** While `{{repo_dir}}/bin/devservers.mjs gate` exits 75 for memory pressure,
   or `{{orchestration_parallel}}` is a number and that many rows are `working`, the task waits
   as `queued`. Where the host can wake this session when a background command ends and no
   worker on the board runs, run `devservers.mjs gate --wait 1800` in the background so the
   queue moves when memory frees.
3. **The launch.** Resolve the provider, model and effort per **Delegating** in `AGENTS.md`.
   On restart keep the recorded choice unless the user changed it. Check the client can
   honor it first. An unavailable choice leaves the row at `waits on you` with the question,
   without a launch request id.

   Just before launch, create the task's empty inbox if absent. Preserve existing mail.
   Write the row as `working` with an unused branch name for a new task.
   In **Worker** record the choice and the request id, `<board root>#<id>@<the inbox's line
   count>`, so a retry of the same launch is recognized and a restart after a new inbox line
   is not. Pass the launch settings, brief and request id per the client's session reference.
   Replace only the request id with the worker id and link. If launch fails, use another
   worker or run here only where the client permits it and the same choice still applies.
   Otherwise report the failure and wait for a decision. A task run here keeps its own
   branch, one task at a time, and its row says so. Never edit the original checkout in place.

When a worker returns, compare its last recorded inbox position with the inbox before
removing the row. If a follow-up arrived after the worker finished, resume it with that
follow-up. Respect a hold or cancellation before any restart. Then update the row. In T3 Code, [link each pull request it opened or
updated to the top-level thread](../../pr/references/t3-code.md#link-a-delegated-pr) first. A
returned open pull request goes to [the PR watcher](../../pr-wait/references/t3-code.md) in T3
Code: failed checks or actionable feedback restart the task with them in its inbox, and a ready
pull request whose run log meets [the tail's **Release** conditions](../lanes/tail.md) restarts
it with `resume Release`. In Amp the dispatcher watches it the same way, per **Pull requests**
in the [session reference]({{target_dir}}/oner/session/amp.md). Then start the `queued` rows
that now fit.

After a compaction or in a new session, read the board and ask the host about each `working`
row's worker. One the host shows running keeps its row. One it shows ended is handled as a
return. When the host cannot tell, ask the owner before starting a replacement: two workers on
one branch undo each other. A replacement in a new checkout of the same branch gets the run
back from `run.mjs next`, which restores it from the local workspace.

## The brief

The worker gets this and nothing from the chat:

- "Load `<the route's skill>` and run this task in this checkout, per the release setting. You
  are a dispatcher worker: the owner never reads your messages. Read your inbox per **A
  worker's inbox** in `{{skills_dir}}/oneshot/SKILL.md`. Return a short result (the pull
  request link, its state, the `decided:` lines, what waits on the owner; **Guard** lines go
  to the guard ledger, and into the result when the ledger write fails), or one stop-list
  question with your recommendation, and nothing else." A `prototype` worker returns its
  variants and asks for the pick instead.
- The request, in the owner's words, verbatim.
- The board's **Decisions** lines whose scope covers the task, as text.
- The absolute path of its inbox, and the branch to create.
- For a restart: every inbox line as text and their count, and the branch to continue, whose
  run log it resumes.

## The inbox

`<id>.inbox.md` beside the board, one line per entry, appended only by the dispatcher.
The worker reads it per **A worker's inbox** in `oneshot`. Keep ordinary follow-ups in the
inbox. A resumed agent can drop chat directives silently.

- A follow-up adds one line in the owner's words.
- A request to finish current work adds `finish` once per affected inbox. Preserve any release
  instruction or other follow-up separately. Read back each entry. Keep tasks `working`.
  Reach active descendants too, including those below a waiting parent. Each reads the root
  directly per **Finish check** in `oneshot`. For a live agent without that check, use the
  host's live steering where available ([T3 Code](t3.md),
  [Amp]({{target_dir}}/oner/session/amp.md#workers)). Pass only the finish limit
  and ask it to relay to its children. Leave unreachable agents unconfirmed.
  Report a written request as queued. Confirm receipt only for agents that acknowledged it
  or returned evidence of applying it. Report completion from results.
- `hold` stops the worker before its next irreversible step. A later go-ahead restarts it.
- An explicit stop of a delegate targets that delegate through the host. A task-wide
  `cancel` ends the run. Cancel the worker through the host as well. For a program, follow
  **From the dispatcher** in `lead`.
- A follow-up that contradicts work already done adds `cancel`. Once the host shows the worker
  ended, restart the task with the whole scope.
- A worker that returned a question or a prototype's variants has ended. The answer or pick
  goes into the inbox and restarts it.

A restart is a fresh worker on the task's branch. Once the host shows the old worker ended,
commit whatever it left uncommitted in its checkout to that branch as one work-in-progress
commit and run `git -C <old
checkout> switch --detach`, so the new checkout can take the branch. Keep the old checkout
until the new worker has read back the commit and the shared run log. When the old checkout is gone,
the worker resumes from the branch, and the owner hears that uncommitted work may have been
lost.
