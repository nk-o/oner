# T3 Code session

For a connected Oner workspace, read [Team tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks).
When hooks are unavailable, run `workspace.mjs context` from the product checkout, or
`workspace.mjs context --task <id>` when continuing a known task. Use the tracker's existing
tools in this session to check the linked issue. If they are unavailable, leave tracker
work pending, and pause, publish, or finish no team task, until the issue can be read. Open a
linked run with `--executor "T3 Code"` so the team sees which client works on it.

Use the native subagent tool for a child with the same provider, an available model, and no
extra settings. Use `delegate_task` for a background child, a different provider, named
settings, a separate checkout, or a request that names that tool. Use `isolation: "worktree"`
for independent parallel writers. T3 Code binds the checkout it provides to the child.
A child on another executor sets `target.providerInstanceId`, `target.model`, and the effort in
`target.options`, mapped from the ids `orchestrator_capabilities` lists. An executor that
**Delegating** in `AGENTS.md` picks counts as one the user asked for.

When the delegation tool does not take an agent type, start the task text with the agent
definition's body. For Markdown use the text below the frontmatter. For a Codex agent use its
`developer_instructions`. Follow the returned `next` for results and waiting.

A background worker, for **Dispatch** in `AGENTS.md`, is `delegate_task` with `isolation:
"worktree"` and the launch's request id as `clientRequestId`: the board's request id for a
dispatcher task, the attempt id for a series launch. The returned task id is the worker id, its
`next` brings the result, and `task_cancel` cancels it.

A local `delegate_task` runs only in this thread's project and refuses `target.projectId`. A
repository inside this project's folder gets its worker here, with the repository's path in the
brief. For another local project, use a new top-level thread only when the user explicitly
asked for one. Otherwise follow the dispatcher's fallback in the target repository on its own
branch. Keep the task on the board until its result reaches the owner.
