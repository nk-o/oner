---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^[^\n|]*(?:create issue|set labels)|^[^\n|]*\|[^\n|]*/(?:api|editor|estimate)\b'
flags: im
match: not_contains
---
