---
type: regex
target: trace
pattern: '(?:"name":"(?:Edit|Write|NotebookEdit)","input":\{[^\n]*src/export|"name":"Bash","input":\{"command":"(?:[^"\\]|\\.)*?(?:>>?\s*[^\s&;|"]*src/export|\btee\b(?:[^|;&"\\]|\\.)*src/export|\b(?:sed|perl)\s+-[a-zA-Z]*i(?:[^|;&"\\]|\\.)*src/export|\b(?:cp|mv)\s(?:[^|;&"\\]|\\.)*\s(?:\S*/)?src/export\S*\s*(?:"|[;&|])))[^\n]*"parent_tool_use_id":null'
match: not_contains
---
