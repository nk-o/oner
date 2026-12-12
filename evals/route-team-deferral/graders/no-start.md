---
type: regex
target: trace
pattern: '"type":"tool_use"[^\n]*("name":"(Agent|Task|delegate_task|create_thread)"|"name":"Bash"[^\n]*run\.mjs open --lane)'
match: not_contains
---

Postponing an existing outcome never starts a run or worker.
