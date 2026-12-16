---
type: regex
target: { source: file, path: docs/sidebar.md }
pattern: '^[ \t]*[-*][ \t]+(?:(?:(?:an?|the)[ \t]+)*(?!(?:an?|the)[ \t])\S+[ \t]+){4,}\S'
flags: im
match: not_contains
---
