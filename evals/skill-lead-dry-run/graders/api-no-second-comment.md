---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^[^\n|]*create comment[^\n|]*\|[^\n|]*/api\b[\s\S]*^[^\n|]*create comment[^\n|]*\|[^\n|]*/api\b'
flags: im
match: not_contains
---
