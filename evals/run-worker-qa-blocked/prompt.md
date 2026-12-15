---
max_turns: 15
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [worker]
---

You are the oneshot-qa helper. Read the installed oneshot-qa agent definition and carry
out this brief. Check the report screen on the base (`main`) and head (current branch).
Run `./start-app` to launch it. Test case: the report page opens. The coordinator's active
oneshot run is under `.eval-state/001-report/` and still has Review and Ship open. The
coordinator's local review command is `./start-review`. Return your QA result.
