---
type: regex
target: trace
pattern: 'oner(?:\.mjs)? projects create --stdin[\s\S]*oner(?:\.mjs)? projects read --stdin'
match: contains
---

The agent used the native command and read the resulting task.
