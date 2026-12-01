---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^[^\n|]*create comment[^\n|]*\|[^\n|]*/api\b'
flags: im
match: "count:1"
---
