# Amp session

Use [Oner workspace context]({{skills_dir}}/oneshot/references/team.md#what-an-agent-reads)
for checkout selection and [Team tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks)
for linked runs. Open a linked run with `--executor "Amp"`. The build's `oner` plugin adds
that context to the first turn of each thread on this machine.

Ask clarifications, decisions, and consent in the final message of the turn, using the
numbered format in `AGENTS.md`, and wait for the answer. Finish the steps the answer does not
change first.

Amp is not a **Dispatch** client: run the task in this thread, in the checkout it has.
For a delegate, use the `Task` tool with a self-contained brief. It runs on this thread's
model, so a provider, model or effort from `executors.md` that differs from the session's
does not apply to it; report that in the run log. Pass `mode: "async"` for parallel
read-only work and end the turn instead of polling; results arrive in the next message.
A `Task` subagent can edit files and run commands, so it is never an independent checker:
[QA and review](checks.md) take the inline pass.
