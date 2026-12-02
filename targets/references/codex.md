# Codex session

Ask clarifications, decisions, and consent in the final response and end the turn in every mode.
Use neither `request_user_input` nor `request_user_input_async` for these questions. The user
follows stopped chats rather than watching a run. Before asking mid-task, finish the steps the
answer does not change in the skill's order. Put every open question in one numbered message.
Take no further action until the user answers, then resume from the progress already made.
A timeout or a preselected option supplies no answer.

For a native `spawn_agent` delegate, pass the brief alone (`fork_turns: "none"`, or the host's
equivalent). Use `wait_agent` at the longest timeout the session permits, and call it again
if the wait returns before the result. Wait through that tool without sleeps between calls.
Follow the active client's tool rules for any app-managed delegate.

For **Dispatch**, use the active client's background worker when it provides one, as in
[T3 Code](t3-code.md). In standalone Codex, follow the ordinary route. Native subagents use
the wait flow above. Codex CLI can run a separate `codex exec --worktree --json` process,
but a dispatcher would need an integration that owns that process and delivers its result
to this session. The [App Server](https://learn.chatgpt.com/docs/app-server) exposes thread
status, turn completion, and interruption for such an integration.
