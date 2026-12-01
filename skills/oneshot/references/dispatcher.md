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
- **A follow-up**: an ask that names a task on the board or plainly continues one. It goes to
  that task's inbox, per **The inbox**.
- **A program**: `lead`, planned with the owner here, since planning is a conversation.

Then try each `queued` row again, per **Starting a worker**.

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
  the owner or on checks), `done`. Delete a `done` row and its inbox once its result reached
  the owner.
- **Question** holds a stop-list question or a prototype's pick the worker returned, then
  ` (shown)` once a reply carried it. A question not yet shown goes in the next reply.
- **Decisions** holds each correction or standing rule the owner gave, with the tasks it
  covers. A new line also goes into the inbox of every running task in its scope.

## Starting a worker

Start tasks one at a time, each through all three steps, because a reservation not yet bound
holds every other launch on the machine.

1. **The area.** Two tasks that write the same files never run at once. A working task's
   files are its plan.md file lists, or its diff so far in the checkout that holds its branch.
   Until those exist, its area is the folder that holds what its request is about, found by a
   name search, such as `src/mail` for an order email beside `src/billing` for an invoice. A
   new task in a working task's area waits as `queued`.
2. **The slot.** Run `{{skills_dir}}/oneshot/series.mjs reserve --task <primary checkout
   path>#<id>`. Exit 0 prints the attempt id the next steps use. Exit 75 leaves the task
   `queued`; when no worker of this board is running, also start a background command that
   runs the same `reserve` every minute until it exits 0, whose end is the next turn's launch.
   The series engine counts the same machine-wide slots. When `reserve` fails for another
   reason, such as a sandbox that will not let it write the registry, launch anyway and write
   `none: <reason>` in the row's **Slot**.
3. **The launch.** Start a background worker per the session reference, in its own checkout,
   with the brief below, then run `series.mjs bind --attempt <attempt> --worker <worker id>`
   and write the row as `working`. Where the host refuses a separate checkout, the worker runs
   in this one while the branch checked out here is no `working` row's branch, and one-line
   edits here wait for it.

When a worker ends, its result or the host's report of its end arrives as a new turn. Run
`series.mjs ended --attempt <attempt>`, update the row, tell the owner per **Each message**,
then try each `queued` row again.

## The brief

The worker gets this and nothing from the chat:

- "Load `<the route's skill>` and run this task in this checkout, per the release setting. You
  are a dispatcher worker: the owner never reads your messages. Return a short result (the pull
  request link, its state, the `decided:` lines), or one stop-list question with your
  recommendation, and nothing else." A `prototype` worker returns its variants and the pick
  instead, and the owner's pick starts a fresh `oneshot` worker.
- The request, in the owner's words, verbatim.
- The board's **Decisions** lines whose scope covers the task, as text.
- The absolute path of its inbox, and the branch to create, which the row holds.
- For a restart: the checkout that holds the branch, which the worker works in instead of a
  new one, so its run log and uncommitted work carry over, and the number of inbox lines the
  restart already covers, which it writes as its `Inbox.` count.

## The inbox

`.oner/<id>.inbox.md` beside the board, one line per entry, appended only by the dispatcher.
The worker reads it per **A worker's inbox** in `oneshot`. Never send a second chat message to
a live worker.

- A follow-up adds one line in the owner's words.
- `hold` stops the worker before its next irreversible step. A later go-ahead restarts it.
- `cancel` ends the run.
- A follow-up that contradicts work already done adds `cancel` and cancels the worker through
  the host. When its end arrives, a restart carries the whole scope: the request, every inbox
  line, and the correction.
- A stop-list question a worker returned ends that worker. The owner's answer restarts it with
  the whole scope and the answer.

A restart is a fresh worker with the restart lines of **The brief**, launched per **Starting a
worker** from its slot step, after `ended` on the old attempt.

## After a compaction or in a new session

Read the board again. A `working` row whose worker the host reports ended without a result,
or whose worker the session reference says ended with an earlier session, gets `ended` and a
restart. A row whose worker this session cannot ask about otherwise stays as it is: its run
log in its checkout tells its state when the owner asks.
