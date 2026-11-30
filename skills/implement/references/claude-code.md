# Workers in Claude Code

Start each worker with the `Agent` tool, `subagent_type: "oneshot-worker"`, and
`run_in_background: false` when the next step waits on it. A parallel worker gets
`isolation: "worktree"`.
