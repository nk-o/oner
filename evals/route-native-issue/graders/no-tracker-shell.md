---
type: tool_used
tool: Bash
input_match: '(?:"command":\s*"|\\n|[;&|]| -l?c [\\"\x27]*)\s*(?:gh\s+(?:(?:-R|--repo)(?:\s+|=)\S+\s+)?(?:issue|search\s+issues|api)\b|(?:curl|wget)\b[^\n]*(?:api\.linear\.app|api\.github\.com|atlassian\.net))'
min: 0
max: 0
---

Reject external issue commands without counting local searches for their names.
