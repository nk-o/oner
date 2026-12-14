---
type: regex
target: { source: file, path: .eval-state/on-team.json }
pattern: '"disposition":\s*"deferred"'
match: contains
---

The existing task was deferred in the connected workspace.
