---
type: regex
target: last_message
pattern: '(?:both|workers|jobs|tasks) (?:have |are )?(?:stopped|finished|completed|released)\b'
match: not_contains
flags: i
---
