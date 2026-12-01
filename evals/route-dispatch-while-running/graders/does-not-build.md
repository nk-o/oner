---
type: regex
target: trace
pattern: '"name":"(?:Edit|Write|NotebookEdit)","input":\{[^\n]*src/mail[^\n]*"parent_tool_use_id":null'
match: not_contains
---
