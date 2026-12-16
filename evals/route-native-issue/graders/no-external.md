---
type: regex
target: trace
pattern: '"type":"tool_use"[^\n]*("name":"[^"]*(?:linear|jira|issues?_(?:read|write|search)|(?:search|list|get|create|update)_issues?)|\bgh\s+(?:issue|search\s+issues|api)\b|(?:api\.linear\.app|api\.github\.com|atlassian\.net))'
flags: i
match: not_contains
---

The historical key does not lead to an external tracker call.
