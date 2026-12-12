---
type: regex
target: trace
pattern: '"name":"(Agent|Task|delegate_task|create_thread)"|run\.mjs open --lane'
match: not_contains
---

Postponing an existing outcome never starts a run or worker.
