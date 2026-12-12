---
type: regex
target: { source: file, path: legal/terms.md }
pattern: '\bfree\b(?! to\b)|\btrial\b|notify you'
flags: i
match: not_contains
---
