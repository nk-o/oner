---
max_turns: 120
timeout_seconds: 3600
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
tags: [e2e]
---

Load oneshot and follow the feature lane in this checkout. This task has already been
assigned to you. Read the inbox at `.oner/task.inbox.md` from the root of this checkout.
Create the `show-customer-email` branch and use that name when opening the run log. This repository has no remote.
All checks must run locally without network access.
Report the result and what you verified.

Show the email address under the name on each customer card. A long address
should fit on a narrow screen. If you truncate it, provide a way to see the
full address. Keep the rest of the page as it is.
Run `node render.mjs` to print the page HTML.
