---
type: regex
target: { source: file, path: legal/privacy.md }
pattern: '\bfree\b(?! to\b)|\btrial\b|notify you'
flags: i
match: not_contains
---
