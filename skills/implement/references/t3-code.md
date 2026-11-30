# Workers in T3 Code

Start each worker with `delegate_task`. It takes no agent type, so its task text opens with the
body of the `oneshot-worker` definition in `{{agents_dir}}/`, per **Delegating** in `AGENTS.md`.
A parallel worker gets `isolation: "worktree"`.
