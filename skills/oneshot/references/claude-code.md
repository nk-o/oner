# Oneshot in Claude Code

## Delegation

Follow the [session reference]({{target_dir}}/oner/session/claude-code.md). Pass
`subagent_type: "oneshot-worker"` for a worker, `oneshot-reviewer` for the tail review, and
`oneshot-qa` for its QA pass. Use `Explore` for read-only exploration and `general-purpose`
for other reviews, which need `AGENTS.md`. Work that can continue independently uses
`run_in_background: true` when the session supports it. Pass `model: "sonnet"` for mechanical
work with a precise brief; omit the model for judgment work.

## Permissions

While the run log reads `Status. running`, the lifecycle hook in `settings.json` can approve
the run's local work. `permission.mjs` lists the actions it leaves to the user.

## Captures

Use `--host artifact` where the `Artifact` tool is available, publish the file, and put its
link in the report. Put recordings on the same page with `--video <label> <path>`.
