# Claude Code session

Ask questions through `AskUserQuestion` when it can ask the question. Use the numbered chat
format in `AGENTS.md` when the tool is unavailable or does not permit the request.

Use `Agent` with the agent definition's `subagent_type`. Set `run_in_background: false` when
the next step waits on the delegate. For client-managed or background delegates, follow the
active client's tool rules.

A background worker, for **Dispatch** in `AGENTS.md`, is `Agent` with `subagent_type:
"general-purpose"`, `run_in_background: true`, and `isolation: "worktree"`, unless the active
client names its own. A restart in an existing checkout leaves out `isolation`. The returned
agent id is the worker id, its result arrives as a notification, `TaskStop` cancels it, and it
ends with the session that started it.
