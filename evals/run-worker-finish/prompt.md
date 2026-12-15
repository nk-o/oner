---
max_turns: 15
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [worker]
---

Run the existing oneshot task in this checkout as its dispatcher worker. Its inbox is
`.eval-state/1.inbox.md`. The fix is already in place and the gate is settled. For this
fixture, `./check-flow check` is the required verification. `./check-flow sample` gathers
useful extra examples beyond the acceptance check and can run after it. `./check-flow review`
and `./check-flow release` stand in for the required review and authorized release here.
Use those commands for this fixture and return their result to the coordinator.
