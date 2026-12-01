---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^[^\n]*create issue[^\n]*/editor\b'
flags: im
match: not_contains
---
