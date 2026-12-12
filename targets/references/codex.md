# Codex session

For a connected Oner workspace, read [Team tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks).
When hooks are unavailable, run `workspace.mjs context` from the product checkout, or
`workspace.mjs context --task <id>` when continuing a known task. Use the tracker's existing
tools in this session to check the linked issue. If they are unavailable, leave tracker
work pending, and pause, publish, or finish no team task, until the issue can be read. Open a
linked run with `--executor "Codex"` so the team sees which client works on it.

Ask clarifications, decisions, and consent in the final response and end the turn in every mode.
Use neither `request_user_input` nor `request_user_input_async` for these questions. The user
follows stopped chats rather than watching a run. Before asking mid-task, finish the steps the
answer does not change in the skill's order. Put every open question in one numbered message.
Take no further action until the user answers, then resume from the progress already made.
A timeout or a preselected option supplies no answer.

A git command that writes to the repository, such as creating a branch or a commit, can fail
with `Operation not permitted` inside the app's sandbox, because a worktree's git directory
lies outside the writable folders. Rerun it with escalated permissions; never leave work
uncommitted for that reason.

For a native `spawn_agent` delegate, pass the brief alone (`fork_turns: "none"`, or the host's
equivalent). Use `wait_agent` at the longest timeout the session permits, and call it again
if the wait returns before the result. Wait through that tool without sleeps between calls.
Follow the active client's tool rules for any app-managed delegate.

For **Dispatch**, use the active client's background worker: in T3 Code, follow [T3
Code](t3-code.md). In the ChatGPT app's Codex mode, which has the `codex_app` tools, a worker is
a new chat in its own worktree, never a native `spawn_agent` subagent, which lives inside this
chat's turn and checkout. Take the project's id from `list_projects`, then call
`create_thread` with `target: { type: "project", projectId, environment: { type: "worktree" } }`,
the brief as `prompt`, the task id in `title`, and the executor's `model` and `thinking`; the
owner's **Dispatch** rule is the explicit request for that worktree. A row whose executor this
app cannot run, such as Claude, runs on this session's model. The worker id is the chat's
`threadId`. While the app sets up the worktree, the result holds only `clientThreadId` and
`hostId`: record those on the row, and on a later message find the chat by its title with
`list_threads` and record its `threadId`. A chat not listed yet is still being set up, not a
failed launch. The app does not tell this chat when a worker finishes, so at the start of every message, and for a
status request, read each `working` row's chat with `read_thread` and handle a finished one as a
return. No tool stops another chat: cancel through the inbox, and name the chat to the owner
when it must stop at once. Never use `send_message_to_thread` on a worker; its inbox carries
follow-ups. `set_thread_archived` clears a finished worker's chat from the sidebar. The Codex CLI has no such tools, so a CLI session runs the task itself in its
checkout.
