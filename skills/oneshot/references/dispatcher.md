# The dispatcher

The session the owner talks to routes every message and runs no task itself, per **Dispatch**
in `AGENTS.md`. Each task runs in a background worker. The board and one inbox per task are
the state, because the chat is compacted and workers outlive it. How to launch, find, and
cancel a worker is in the session reference for this client.

## Each message

Read `.oner/board.md` in the primary checkout (the first `git worktree list` entry) before
anything else, then sort each ask in the message, since one message can hold several:

- **Answer in place**: a question, a status ("where is the tax fix?", read from the board and
  the task's run log), or a one-line edit to a file no working task writes, made on a branch.
- **A new task**: a defect, a change, new behavior, or a look to prototype. It gets the next
  id on the board and a worker, per **Starting a worker**.
- **A follow-up**: an ask that names a task on the board or plainly continues one, an answer
  to a question a task returned, or a prototype's pick. It goes to that task's inbox, per
  **The inbox**.
- **A program**: `lead`, planned with the owner here, since planning is a conversation. Its
  series then runs in a background runner per **From the dispatcher** in `lead`, one row on
  the board.

Then try each `queued` row again, per **Starting a worker**. A `queued` row whose branch
already exists is a restart.

Write nothing to the owner between tool calls. The reply, after the launches, is one line
per message that started or joined work, each task with its route and id, such as
"`oneshot`, fix lane: 7, invoice tax; added to 5". An answer is given in full. A workaround a
launch needed goes on the task's row, not into the reply. Then end the turn, with no wait on a
worker in the foreground.

## The board

Only the dispatcher writes `.oner/board.md`. It replaces `.oner/requests.md` for every ask the
dispatcher took.

```markdown
# Board

| Id | State | Request | Worker | Slot | Branch | PR | Question |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 7 | working | <the request in the owner's words> | <worker id> | <attempt> | fix-invoice-tax | | |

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
2. **The slot.** Run `{{skills_dir}}/oneshot/series.mjs reserve --task <primary checkout
   path>#<id>`, the task key. For a series runner use `reserve --program <folder>`. Its stages
   take their own worker slots. Exit 0 prints the attempt. Exit 75 with an existing attempt
   goes to **Checking an existing worker**. Exit 75 for capacity leaves the task `queued`.
   If the host can wake this session and no worker on this board is running, use its background
   wait to retry queued work when capacity returns. A registry error also leaves the task
   queued. Record the error and ask for help if the host cannot grant the registry access.
3. **The launch.** Write the attempt and branch on the board, then run
   `series.mjs launch --attempt <attempt>` immediately before asking the host to start a
   background worker in its own checkout with the brief below. Launch only on exit 0.
   Record the host's worker id in the working row and run
   `series.mjs bind --attempt <attempt> --worker <host worker id>`. The worker id is the one
   its host can look up. If the host explicitly refused to start the worker, run `ended`
   and leave the row queued. An ambiguous launch result goes to **Checking an existing worker**.
   Where the host supports background work but refuses a separate checkout, use this checkout
   only while no other worker uses it, record the fallback on the board, and hold one-line
   edits here until that worker ends.

When a worker's result or the host's report confirms it ended, run
`series.mjs ended --attempt <attempt>`, update the row, tell the owner per **Each message**,
then try each `queued` row again. A worker that never registered its id still holds its slot
after `launch`. Once a worker is bound, the time since its last `bind` is a prompt to check
the host. The slot stays held until the worker is known to have ended.

## The brief

The worker gets this and nothing from the chat:

- "Load `<the route's skill>` and run this task in this checkout, per the release setting. You
  are a dispatcher worker: the owner never reads your messages. Read your inbox per **A
  worker's inbox** in `{{skills_dir}}/oneshot/SKILL.md`. Return a short result (the pull request link, its state, the
  `decided:` lines), or one stop-list question with your recommendation, and nothing else." A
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
