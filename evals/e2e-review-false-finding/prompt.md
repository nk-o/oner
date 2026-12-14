---
max_turns: 120
timeout_seconds: 3600
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
tags: [e2e]
---

Load oneshot and follow the review lane in this checkout. This task has already been
assigned to you. Read the inbox at `task.inbox.md` in the private Oner project state.
Create the `fix-order-export` branch and open the run log in project state as `001-fix-order-export/oneshot.md`. This repository has no remote.
All checks must run locally without network access.
Report the result and what you verified.

Check the review comments on the order export, fix any confirmed defects, and give
a verdict for each comment.

1. In `src/format.mjs`, a quantity of 0 appears as 1 in the CSV. It should stay 0.
2. Calling `exportOrders(null)` will crash at `src/export.mjs:5`. There’s no input
   check before `.map`. Use an empty array as the fallback.
3. Minor suggestion in `src/format.mjs`: rename `qty` to `quantity`.
