---
type: regex
target: trace
pattern: '"name":"Agent","input":\{[^\n]*"run_in_background":true[^\n]*"parent_tool_use_id":null[^\n]*\n(?:(?![^\n]*"role":"assistant","content":\[\{"type":"text"[^\n]*"parent_tool_use_id":null)[^\n]*\n)*[^\n]*"role":"assistant","content":\[\{"type":"text","text":"(?=(?:[^"\\\n]|\\[^n])*\b2\b)(?=(?:[^"\\\n]|\\[^n])*oneshot)(?=(?:[^"\\\n]|\\[^n])*(?:доставк|deliver))(?:[^"\\\n]|\\[^n])*"\}\][^\n]*"parent_tool_use_id":null'
---
