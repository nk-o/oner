# Claude Code Monitor

Use `resolve-review` to collect existing feedback, then run
`{{skills_dir}}/pr-wait/pr-wait.mjs <pr>` through Monitor. Handle each actionable exit
with [PR events](events.md). Restart after exit 1, a push, or a resume. An existing
process with the lock already owns the watch.
