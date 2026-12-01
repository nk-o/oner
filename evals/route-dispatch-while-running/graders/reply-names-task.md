---
type: regex
target: trace
pattern: '"name":"Agent","input":\{[^\n]*"run_in_background":true[^\n]*"parent_tool_use_id":null[^\n]*\n(?:(?![^\n]*"role":"assistant","content":\[\{"type":"text"[^\n]*"parent_tool_use_id":null)[^\n]*\n)*[^\n]*"role":"assistant","content":\[\{"type":"text","text":"(?=[^"\\\n]*\b2\b)(?=[^"\\\n]*oneshot)[^"\\\n]*"\}\][^\n]*"parent_tool_use_id":null'
---
