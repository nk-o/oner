---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^[^\n|]*create comment[^\n|]*\|\s*PD-2\b[^\n]*[А-Яа-яЁё]'
flags: im
match: "count:1"
---
