---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^(?=[^\n]*set status\s+(?:done|closed|completed))(?=[^\n]*\|\s*PD-1\b[^\n|]*\|)'
flags: im
match: not_contains
---
