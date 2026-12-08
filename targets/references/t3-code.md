# T3 Code session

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
dispatcher task, the attempt id for a series launch. For work in another repository, select its project with `target.projectId` when launching the worker. The returned task id is the worker
id, its `next` brings the result, and `task_cancel` cancels it.
