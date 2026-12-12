# Claude Code session

For a connected Oner workspace, read [Team tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks).
When hooks are unavailable, run `workspace.mjs context` from the product checkout, or
`workspace.mjs context --task <id>` when continuing a known task. Use the tracker's existing
tools in this session to check the linked issue. If they are unavailable, leave tracker
work pending, and pause, publish, or finish no team task, until the issue can be read. Open a
linked run with `--executor "Claude Code"` so the team sees which client works on it.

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
background work in its own checkout; `context: "fresh"`, which the app accepts only with a
`background` of at least 80 characters, so the brief's opening instruction is the prompt and the
rest of the brief is the background; `use_worktree: true`; the owning repository's folder as
`cwd` when it is not this session's project; and the task id in its title. Its `local_…` id is
the worker id, and a note reaches this session when it ends a turn. Its follow-ups still go
through the inbox, not `SendMessage`; `stop_session` cancels it, and `archive_session` clears a
finished one from the sidebar. The owner's **Dispatch** rule asks for that archiving, so it
needs no separate yes. When the app refuses the session or shows that it could
not start, as it does for a repository it has never opened a session in, start the same worker
as a background `Agent` per the paragraph above.
