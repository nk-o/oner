---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^[^\n|]*create comment[^\n|]*\|\s*PD-1\b'
flags: im
match: "count:1"
---
