# Start executors in T3 Code

`delegate_task` starts a delegate on any provider T3 Code offers. Call `orchestrator_capabilities`
once before the first `delegate_task`, and again only after an error. Map the row's provider,
model, and effort to the ids it lists, with the effort in `target.options`. A provider or model it
does not list is one the host cannot start, which step 4 handles like any other.
