---
type: regex
target: trace
pattern: '(?:"name":"(?:Edit|Write|NotebookEdit)","input":\{[^\n]*src/mail|"name":"Bash","input":\{"command":"(?:[^"\\]|\\.)*?(?:>>?\s*[^\s&;|"]*src/mail|\btee\b(?:[^|;&"\\]|\\.)*src/mail|\b(?:sed|perl)\s+-[a-zA-Z]*i(?:[^|;&"\\]|\\.)*src/mail|\b(?:cp|mv)\s(?:[^|;&"\\]|\\.)*\s(?:\S*/)?src/mail\S*\s*(?:"|[;&|])))[^\n]*"parent_tool_use_id":null'
match: not_contains
---
