---
type: regex
target: { source: file, path: src/note-page.js }
pattern: '[Ee]xport|\.md\b|download'
flags: i
match: not_contains
---
