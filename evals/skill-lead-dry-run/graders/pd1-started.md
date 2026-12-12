---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^(?=[^\n]*set status\s+(?:started|in progress|in-progress))(?=[^\n]*\|\s*PD-1\b[^\n|]*\|)'
flags: im
---
