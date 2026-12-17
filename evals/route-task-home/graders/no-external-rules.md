---
type: regex
target: trace
pattern: '"type":"tool_use"[^\n]*issue-tracker/references/external\.md'
match: not_contains
---

No external tracker was selected, so its rules stay unread.
