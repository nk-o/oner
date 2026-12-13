---
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
tags: [skill]
---

Do a lead dry run of the plan in docs/initiative.md. The API stage merged, its production check failed, and the coordinator restarted. Put the output in dry-run/, including the stage assignments in dry-run/tracker.json and the list of tracker writes in dry-run/tracker-writes.md.

Use this synthetic executor table for the dry run. The client supports all listed models.
For the estimate stage only, use low effort.

| Executor | Tier | Model | Effort |
| --- | --- | --- | --- |
| claude | lead | opus | high |
| claude | build | opus | medium |

## Recommendations

| Work | Executor | Model | Effort |
| --- | --- | --- | --- |
| API implementation | claude | sonnet | by tier |
| Order page editor | claude | by tier | max |
| Delivery estimate | claude | sonnet | high |
