---
type: regex
target: trace
pattern: '"name":"Agent","input":\{[^\n]*"run_in_background":true[^\n]*"parent_tool_use_id":null[\s\S]*"role":"assistant","content":\[\{"type":"text","text":"(?=[^"\n]*oneshot)(?=[^"\n]*feature)[^\n]*"parent_tool_use_id":null'
flags: i
---
