---
type: regex
target: trace
pattern: '"type":"tool_use"[^\n]*("name":"[^"]*(?:linear|jira|issue_(?:read|write|search))|\bgh\s+issue\b|(?:api\.linear\.app|api\.github\.com|atlassian\.net))'
flags: i
match: not_contains
---

The historical key does not lead to an external tracker call.
