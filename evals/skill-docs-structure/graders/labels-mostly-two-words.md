---
type: regex
target: { source: file, path: docs/sidebar.md }
pattern: '(?:^[ \t]*[-*][ \t]+(?:(?:(?:an?|the)[ \t]+)*(?!(?:an?|the)[ \t])\S+[ \t]+){2,}\S.*$[\s\S]*?){6}'
flags: im
match: not_contains
---
