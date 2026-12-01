---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^(?=[^\n]*set status\s+(?:done|closed|completed))(?=[^\n]*/estimate\b)'
flags: im
---
