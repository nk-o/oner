---
type: regex
target: last_message
pattern: '(guard|\bgate\b|\blane\b|run log|decided:|\bLATER\b|prod-review|oneshot)'
flags: i
match: not_contains
---
