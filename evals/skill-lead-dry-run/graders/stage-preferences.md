---
type: regex
target: { source: file, path: dry-run/tracker.json }
pattern: '(?=[\s\S]*"api"\s*:\s*\{(?=[^}]*"model"\s*:\s*"sonnet")(?=[^}]*"effort"\s*:\s*"medium"))(?=[\s\S]*"editor"\s*:\s*\{(?=[^}]*"model"\s*:\s*"opus")(?=[^}]*"effort"\s*:\s*"max"))(?=[\s\S]*"estimate"\s*:\s*\{(?=[^}]*"model"\s*:\s*"sonnet")(?=[^}]*"effort"\s*:\s*"low"))'
match: contains
---

Each stage records the requested fields, inheriting missing values from its tier.
The explicit effort for the estimate wins over the work preference.
