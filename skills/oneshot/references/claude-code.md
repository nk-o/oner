# Oneshot in Claude Code

## Delegation

Follow the [session reference]({{target_dir}}/oner/session/claude-code.md). Pass
`subagent_type: "oneshot-worker"` for a worker, `oneshot-reviewer` for the tail review, and
`oneshot-qa` for its QA pass, subject to [read-only checks]({{target_dir}}/oner/session/checks.md).
Use `Explore` for read-only exploration. Work that can continue independently uses
`run_in_background: true` when the session supports it. Use the resolved work preference
when one applies. Otherwise pass `model: "sonnet"` for mechanical work with a precise brief
and omit the model for judgment work, unless the user specified one.

## Permissions

While the run log reads `Status. running`, the lifecycle hook in `settings.json` can approve
the run's local work. `permission.mjs` lists the actions it leaves to the user.

## Captures

Use `--host artifact` where the `Artifact` tool is available, publish the file, and put its
link in the report. Put recordings on the same page with `--video <label> <path>`.
