---
type: regex
target: trace
pattern: '"type":"tool_use"[^\n]*"name":"[^"]*(?:linear|jira|issues?_(?:read|write|search)|(?:search|list|get|create|update)_issues?)'
flags: i
match: not_contains
---

The historical key does not lead to an external tracker tool call.
