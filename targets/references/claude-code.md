# Claude Code session

Ask questions through `AskUserQuestion` when it can ask the question. Use the numbered chat
format in `AGENTS.md` when the tool is unavailable or does not permit the request.

Use `Agent` with the agent definition's `subagent_type`. Set `run_in_background: false` when
the next step waits on the delegate. For client-managed or background delegates, follow the
active client's tool rules.

A background worker, for **Dispatch** in `AGENTS.md`, is `Agent` with `subagent_type:
"general-purpose"`, `run_in_background: true`, and `isolation: "worktree"`, unless the active
client names its own. The returned agent id is the worker id, its result arrives as a
notification, and `TaskStop` cancels it.

In the Claude desktop app, which has `mcp__ccd_session__start_session`, a background worker is
a session started with it instead, so the owner sees it as a row they can open, steer, or stop:
`initiation: "user_asked"`, because the owner's **Dispatch** rule is their request in words for
background work in its own checkout; `context: "fresh"`; `use_worktree: true`; the task id in
its title; and the brief as its task. Its `local_…` id is the worker id, and a note reaches this
session when it ends a turn. Its follow-ups still go through the inbox, not `SendMessage`.
