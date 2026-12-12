---
type: regex
target: { source: file, path: src/note-page.js }
pattern: '(?:["\x27]|>)\s*export\s*(?:["\x27]|<)|\.md\b|download'
flags: i
match: not_contains
---
