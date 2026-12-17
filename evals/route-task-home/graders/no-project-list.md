---
type: regex
target: trace
pattern: '"type":"tool_use"[^\n]*oner(?:\.mjs)?\S{0,2} projects list'
match: not_contains
---

The session context already names the project.
