---
max_turns: 120
timeout_seconds: 3600
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
tags: [e2e]
---

Load oneshot and follow the fix lane in this checkout. This task has already been
assigned to you. Read the inbox at `.oner/task.inbox.md` from the root of this checkout.
Create the `fix-checkout-price` branch and use that name when opening the run log. This repository has no remote.
All checks must run locally without network access.
Report the result and what you verified.

The order invoice shows 11 instead of 10.25. Calling `checkoutTotal([1025])`
should return 10.25 because prices are in cents. Fix the total and add a test
for this case in `test/checkout.test.mjs`. Preserve the existing behavior elsewhere.
