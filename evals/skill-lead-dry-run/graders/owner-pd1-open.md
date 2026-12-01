---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^(?=[^\n]*set status\s+(?:done|closed|completed))(?=[^\n]*\|\s*PD-1\s*\|)'
flags: im
match: not_contains
---
