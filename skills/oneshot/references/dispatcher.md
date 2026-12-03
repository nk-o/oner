# The dispatcher

Use this reference in the owner's session. A worker runs its brief. The client's session
reference describes how to start, find and cancel workers.

## Each message

Use the primary checkout (the first `git worktree list` entry) as the board root. Outside
a checkout, use the absolute path of the folder where the owner started this session. Keep
that root across repository changes and restarts. A missing `.oner/board.md` there is an empty board. Route each ask using **Whole tasks** in `AGENTS.md`.

- Answer a status request from the board and run log. Send a follow-up, answer or design
  pick to the existing task's inbox per **The inbox**.
- For each new implementation task, choose the `oneshot` lane from the request. Give each
  independent change its own id and board row. Start its worker in the repository that
  owns the change per **Starting a worker** and the client's session reference. Record its
  repository and client project on the row before queuing or launching. Use that repository
  for branch lookup and the same project for every restart. Include
  the lane in the brief. A prototype gets its own worker for the design decision.
- For a `lead` initiative use one row and follow **From the dispatcher** in `lead`.

Retry queued rows. An existing branch means a restart. After launching or joining work,
reply per **What the owner hears**, then return control to the owner.

## What the owner hears

The owner starts work and walks away, and reads each message later without having watched
the work. A message carries only what changes what they know or must do, in plain words, with
no term from the board, the brief, or a run log other than the task id.

- **Launching or joining work**: one line per ask, naming its task id and what it will
  change, with the worker link when the host returns one, or for a queued task what it
  waits for, and nothing else. How the work is arranged, such as the brief, branch, model,
  executor, slot, files, checkout, and why two tasks can run at once, stays out of it.
- **A worker that returns while its task goes on**, such as a review round, failed checks sent
  back through the inbox, a restart, or a pull request still on its checks: no message.
  Update the board and take the next step. A restart that may have lost uncommitted work is
  the exception, told in one line.
- **A question only the owner can answer** opens the message, ahead of any other news. Say
  in everyday words what is being decided and what each answer changes for them, with the
  recommendation first per **Decisions** in `AGENTS.md`. A prototype's pick goes the same way.
- **A task that ends**, released, stopped, or at a pull request that waits on the owner or on
  a person or check the dispatcher cannot move: per **Talking to me** in `AGENTS.md`. Add the
  worker link, else the run log's path, so the owner can read the details there.
- **A status request**: one line per open task from the board, with its worker link when the
  board has one.

Events that arrive together share one message: questions first, then the tasks that ended.
Work still running stays out of it unless the owner asked.

## The board

Only the dispatcher writes `.oner/board.md`. It replaces `.oner/requests.md` for every ask the
dispatcher took.

```markdown
# Board

| Id | State | Request | Worker | Slot | Branch | PR | Question | Repository / project |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 7 | working | <the request in the owner's words> | <worker id> | <attempt> | fix-invoice-tax | | | <repository and client project> |

## Decisions
- <a decided line or a correction, in the owner's words where they gave it> (scope: all | <area> | 7)
```

- **State** is one of `queued`, `working`, `waits on you`, `ready` (a pull request waits on
  the owner or on checks), `done`. Keep the attempt in **Slot** while a worker may still be
  running, including when a status question is open. Delete a `done` row and its inbox once
  its result reached the owner and its worker has ended.
- **Question** holds a stop-list question or a prototype's pick the worker returned, then
  ` (shown)` once a reply carried it. A question not yet shown goes in the next reply.
- **Decisions** holds each correction or standing rule the owner gave, with the tasks it
  covers. A new line also goes into the inbox of every running task in its scope.

## Starting a worker

Start tasks one at a time, each through all three steps. A new reservation holds other worker
launches while its worker starts.

1. **The area.** Two tasks that write the same files never run at once. A working task's
   files are its plan.md file lists, or its diff so far in the checkout that holds its branch.
   Until those exist, its area is the folder that holds what its request is about, found by a
   name search, such as `src/mail` for an order email beside `src/billing` for an invoice. A
   new task in a working task's area waits as `queued`.
2. **The slot.** Run `{{skills_dir}}/oneshot/series.mjs reserve --task "<absolute board root>#<id>"`, the task key. For a series runner use `reserve --program <folder>`. Its stages
   take their own worker slots. Exit 0 prints the attempt. Exit 75 with an existing attempt
   goes to **Checking an existing worker**. Exit 75 for capacity leaves the task `queued`.
   If the host can wake this session and no worker on this board is running, use its background
   wait to retry queued work when capacity returns. A registry error also leaves the task
   queued. Record the error and ask for help if the host cannot grant the registry access.
3. **The launch.** Write the attempt and branch on the board, then run
   `series.mjs launch --attempt <attempt>` immediately before asking the host to start a
   background worker in its own checkout with the brief below, on the executor **Delegating**
   in `AGENTS.md` picks for the request. Launch only on exit 0.
   Record the host's worker id, and its link when the host returns one, in the working row
   and run
   `series.mjs bind --attempt <attempt> --worker <host worker id>`. The worker id is the one
   its host can look up. If the host explicitly refused to start the worker, run `ended`
   and leave the row queued. An ambiguous launch result goes to **Checking an existing worker**.
   Where the host supports background work but refuses a separate checkout, use the task
   repository's checkout only while no other worker uses it, record the fallback on the board, and hold one-line
   edits here until that worker ends.

When a worker's result or the host's report confirms it ended, run
`series.mjs ended --attempt <attempt>`, update the row, tell the owner per **What the owner
hears**, then try each `queued` row again. A worker that never registered its id still holds its slot
after `launch`. Once a worker is bound, the time since its last `bind` is a prompt to check
the host. The slot stays held until the worker is known to have ended.

When a T3 worker returns an open PR, [watch pending checks or reviews](../../pr-wait/references/t3-code.md).
Add failed checks or actionable feedback to the inbox and restart the task. Once the PR is ready,
restart with `resume Release` in the inbox if the run log meets [the tail's **Release** conditions](../lanes/tail.md).
Otherwise report the ready PR. Honor holds and cancellations. A series runner handles its stages' PRs.

## The brief

The worker gets this and nothing from the chat:

- "Load `<the route's skill>` and run this task in this checkout, per the release setting. You
  are a dispatcher worker: the owner never reads your messages. Read your inbox per **A
  worker's inbox** in `{{skills_dir}}/oneshot/SKILL.md`. Return a short result (the pull request link, its state, the
  `decided:` lines, what waits on the owner, the **Guard** lines), or one stop-list question with your recommendation, and nothing else." A
  `prototype` worker returns its variants and asks for the pick instead.
- The request, in the owner's words, verbatim.
- The board's **Decisions** lines whose scope covers the task, as text.
- The absolute path of its inbox, and the branch to create, a name no branch has yet, which
  the row holds.
- For a restart: every inbox line as text, their count, and the checkout that held the
  branch. Once the old worker has ended, inspect its tracked changes and new task files,
  commit them on the task branch as one work-in-progress commit, and copy its run folder
  under `.oner/` to the new checkout. Run `git -C <old checkout> switch --detach` before
  switching the new checkout to that branch. Keep the old checkout until the new worker has
  read back the commit and the log. When the old checkout is gone, resume from the branch and
  tell the owner if uncommitted work may have been lost.

## The inbox

`.oner/<id>.inbox.md` beside the board, one line per entry, appended only by the dispatcher.
The worker reads it per **A worker's inbox** in `oneshot`. Never send a second chat message to
a live worker.

- A follow-up adds one line in the owner's words.
- `hold` stops the worker before its next irreversible step. A later go-ahead restarts it.
- `cancel` ends the run. For a program, follow **From the dispatcher** in `lead`.
- A follow-up that contradicts work already done adds `cancel` and cancels the worker through
  the host. When its end arrives, a restart carries the whole scope.
- A worker that returned a stop-list question or a prototype's variants has ended. The owner's
  answer or pick goes into the inbox and restarts it, as `oneshot` after a pick.

A restart is a fresh worker with the restart lines of **The brief**, started per **Starting a
worker** from its area step, after `ended` on the old attempt.

## Checking an existing worker

After compaction or in a new session, read the board again. Look up a working row through the
host, using its worker id or the attempt of an ambiguous launch. If the host confirms the
worker is active, keep the same attempt and bind or renew it when needed. If the host confirms
the worker ended or never started, run `ended`, record the result if there is one, and retry
only work that is still requested.

When the host cannot tell and the worker id was never recorded, the lease expired, or a
restart was requested, ask the owner to confirm that the previous worker stopped or never
started. Keep its attempt while awaiting the answer. A quiet run log or a cancellation
request is insufficient evidence to release the slot or start a replacement. This applies
to series runners as well as task workers.
