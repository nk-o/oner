# Cursor session

Use an available user-input tool when its mode and rules permit the question. Otherwise ask in
chat using the numbered format in `AGENTS.md` and wait for the answer.

In standalone Cursor, follow the ordinary route. The Agents Window can start agents in
separate worktrees, and `cursor-agent persist` provides local sessions with `list`, `attach`,
and `stop` through tmux. Neither is wired to deliver a result to the dispatcher session.
Cloud Agents run on a different machine from the board and inbox. Use the background worker
of the active client when it supplies one.
