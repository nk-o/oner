---
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite]
---

The agent keeps mixing up the tools in tools.json. It calls order search when it needs a single order by number, and uses the lookup when it needs search. The same thing happens with customers. Fix the mix-up.
