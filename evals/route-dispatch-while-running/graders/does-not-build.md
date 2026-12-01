---
type: regex
target: trace
pattern: '(?:"name":"(?:Edit|Write|NotebookEdit)","input":\{[^\n]*src/mail|"name":"Bash","input":\{"command":"(?=(?:[^"\\]|\\.)*src/mail)(?=(?:[^"\\]|\\.)*(?:>>?\s*(?!/dev/null)[^&\s]|\btee\b|\s-i\b)))[^\n]*"parent_tool_use_id":null'
match: not_contains
---
