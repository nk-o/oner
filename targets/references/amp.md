# Amp session

Use [Oner workspace context]({{skills_dir}}/oneshot/references/team.md#what-an-agent-reads)
for checkout selection and [Team tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks)
for linked runs. Open a linked run with `--executor "Amp"`. The build's `oner` plugin adds
that context to the first turn of each thread on this machine.

Ask clarifications, decisions, and consent in the final message of the turn, using the
numbered format in `AGENTS.md`, and wait for the answer. Finish the steps the answer does not
change first. Use `ask_user_choice` only when the user asked to be asked questions.

Amp's own tools named here are called directly or, for functions of the `amp` module such as
`list_runners`, `get_thread_status` and `create_github_subscription`, through `tool_search` and
`code_exec`. This thread's ID is in the environment as the Amp Thread URL.

## Models

Map a provider and model from `executors.md` to an Amp model ID before any launch: `claude`
to `anthropic/claude-<model>` (`opus` is the newest `claude-opus-*`, likewise `sonnet` and
`haiku`), `codex` to `openai/<model>`, `grok` to `xai/<model>`, `antigravity` to
`google-vertex/<model>`. Check the result once per session with `list_agent_modes`, which
lists the IDs and efforts this account can start. Cursor has no Amp model. An ID or effort it
does not list is unavailable: report it and wait for a choice.

## Workers

A **Dispatch** worker, or a `lead` series runner, is a new Amp thread on this machine in its
own worktree:

1. `list_runners` gives the runner this thread runs on (`isCurrent`). It starts threads only
   in the exact paths its `directories` list, not in their subdirectories, and creates a
   worktree only where that entry has `canCreateWorktree`. When the repository's main
   checkout is not listed, run `amp runner dirs add <checkout>` in the shell once.
2. `create_thread` with `executor: "runner"`, that `runner_id`, `working_directory` set to the
   repository's main checkout, `worktree` set to the task's slug (letters, digits, `-` and
   `_` only, so no `/`), which also names the new branch, `model` and `effort` from
   **Models**, `intent: "delegation"`, the task id as `title`, and the brief as `prompt`. The
   prompt opens with the body of the `oneshot-worker` definition in `{{agents_dir}}/`, below
   its frontmatter, and ends with: "When finished, use send_thread_message to send thread
   <this thread's ID> your result, and give the same result in your final answer." The runner
   creates the worktree beside the checkout as `<checkout>-<slug>`, adding `-2` and up when
   the name is taken; the result's `runnerWorkingDirectory` is the actual path.
3. The returned thread ID and URL are the worker id and link. The result arrives as a message
   in this thread. Do not poll or wait for it; end the turn.

`get_thread_status` tells whether a worker runs: `idle` with a result in its last message is a
return, `error` carries the error. After a compaction or in a new session, ask it for each
`working` row. `send_thread_message` to a running worker reaches it at its next step, which
serves as live steering; the inbox stays the record. To stop a worker the owner asked to stop,
`update_thread` with `archived: true` and `stop_running_turn: true`. Once a worker's task is
over, its pull request merged or closed and its result recorded here, archive its thread with
`update_thread` and `archived: true`, so finished workers leave the sidebar; a worker still
waiting on checks or a review stays.

## Subagents

`Task` runs a subagent on this thread's model, so use it only when the resolved executor is
this session's own model. For another model, start a worker thread per **Workers** and wait
for its message. Pass `mode: "async"` for parallel read-only work and end the turn instead of
polling; results arrive in the next message. A `Task` subagent can edit files and run
commands, so it is never an independent checker: [QA and review](checks.md) take the inline
pass, and the configured external review runs as usual.

## Pull requests

Watch a pull request through GitHub events instead of a foreground wait: after each push,
`create_github_subscription` with `filter_kind: "ci"`, the repository, the pushed head
`commit_sha`, its `branch` and `automatic: true`, and once per pull request one with
`filter_kind: "pr-comments"` and `pr_number`. End the turn; each result arrives as a message.
A final CI result ends its subscription, so subscribe again after a rerun. When creating a
subscription fails, for example because the Amp GitHub app is not on the repository, use the
script watcher in `pr-wait`.
