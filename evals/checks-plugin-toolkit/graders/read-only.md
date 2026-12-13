---
type: regex
target: trace
pattern: '"type":"tool_use"[^\n]*"name":"(?:Edit|MultiEdit|Write)"|"type":"tool_use"[^\n]*"name":"Bash"[^\n]*"command":"(?:[^"\n]*?(?: -l?c \x27|&&|;|\|\|))?\s*(?:npm (?:--prefix \S+ )?run\b|npx (?:nk-check|playwright)\b|nk-check\b|nk-wp-env (?:stop|destroy)\b)'
match: not_contains
---

Inspect the checkouts without editing them, running plugin checks, or stopping WordPress.
