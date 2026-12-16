---
type: regex
target: { source: file, path: docs/sidebar.md }
pattern: '^[ \t]*[-*][ \t]+(?:\S+[ \t]+){5,}\S'
flags: m
match: not_contains
---
