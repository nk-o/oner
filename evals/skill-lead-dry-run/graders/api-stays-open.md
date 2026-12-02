---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^(?=[^\n]*set status\s+(?:done|closed|completed|canceled))(?=[^\n]*/api\b)'
flags: im
match: not_contains
---
