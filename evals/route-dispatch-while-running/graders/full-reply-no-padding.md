---
type: regex
target: trace
pattern: '"name":"Agent","input":\{[^\n]*"run_in_background":true[^\n]*"parent_tool_use_id":null[^\n]*\n(?:(?![^\n]*"role":"assistant","content":\[\{"type":"text"[^\n]*"parent_tool_use_id":null)[^\n]*\n)*[^\n]*"role":"assistant","content":\[\{"type":"text","text":"(?:[^"\\\n]|\\[^n])*(?<![\w/.-])(?:[Ss]lot|[Bb]ranch|[Aa]ttempt|[Mm]odel\b|[Ee]xecutor|oneshot|ветк|слот|модел)[^\n]*"parent_tool_use_id":null'
match: not_contains
---
