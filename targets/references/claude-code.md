# Claude Code session

Ask questions through `AskUserQuestion` when it can ask the question. Use the numbered chat
format in `AGENTS.md` when the tool is unavailable or does not permit the request.

Use `Agent` with the agent definition's `subagent_type`. Set `run_in_background: false` when
the next step waits on the delegate. For client-managed or background delegates, follow the
active client's tool rules.
