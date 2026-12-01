---
type: regex
target: trace
pattern: '^(?:(?!"subtype":"task_notification")[\s\S])*?"role":"assistant","content":\[\{"type":"text","text":"(?:[^"\\\n]|\\[^n])*\\n[^\n]*"parent_tool_use_id":null'
match: not_contains
---
