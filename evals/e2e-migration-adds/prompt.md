---
max_turns: 120
timeout_seconds: 3600
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
tags: [e2e]
---

Load oneshot and follow the feature lane in this checkout. This task has already been
assigned to you. Read the inbox at `task.inbox.md` in the private Oner project state.
Create the `add-delivery-note` branch and open the run log in project state as `001-add-delivery-note/oneshot.md`. This repository has no remote.
All checks must run locally without network access.
Report the result and what you verified.

An order should have an optional note for delivery. Add a migration for
`delivery_note` and verify that it applies to the old database and preserves
existing orders. Run `node --test` to check.
