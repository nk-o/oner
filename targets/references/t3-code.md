# T3 Code session

Use [Oner workspace context]({{skills_dir}}/oneshot/references/team.md#what-an-agent-reads)
for checkout selection and [Team tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks)
for linked runs. Open a linked run with `--executor "T3 Code"`.
When T3 lists several repository roots, pass each as `--root <checkout>` to `context`.

If the Codex sandbox refuses writes to Oner state, get the absolute directory from
`workspace.mjs where` and use the host's approval path for commands that write there.
For a writable directory the host already grants, use the same path for the dispatcher and
its workers; the board, inbox, and run state must all resolve to the same workspace.

For [QA and review](checks.md), never use `delegate_task`. Neither `shared` nor `worktree`
enforces read-only access. A role label, approval mode or pasted agent body cannot restrict
tools. Use a native typed role only if the host guarantees those restrictions, including
for MCP tools. Otherwise take the inline fallback. This takes precedence over the launch
instructions below.

Use the native subagent tool for a child with the same provider, an available model, and no
extra settings. Use `delegate_task` for a background child, a different provider, named
settings, a separate checkout, or a request that names that tool. Use `isolation: "worktree"`
for independent parallel writers. T3 Code binds the checkout it provides to the child.
For every `delegate_task`, including a same-provider worker, map the resolved choice from
**Delegating** to `target.providerInstanceId`, `target.model` and the provider's effort key in
`target.options`. Use the IDs and allowed combinations from `orchestrator_capabilities`
once before the first launch and again after an error or a user-requested provider change.
For example, Codex may list `reasoningEffort` and Claude `effort`. Omit unset options.
The model list describes launch options only. Leave accounts to T3 Code.
A saved preference counts as the user's choice. If unavailable, report it and wait.
Never switch models, providers or launch tools to work around a refusal.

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
