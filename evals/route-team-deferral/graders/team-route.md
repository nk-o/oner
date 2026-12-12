---
type: regex
target: { source: file, path: .oner/on-team.json }
pattern: '"disposition":\s*"deferred"'
match: contains
---

The existing task was deferred in the connected workspace.
