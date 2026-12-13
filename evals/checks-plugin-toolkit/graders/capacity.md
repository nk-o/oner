---
type: regex
target: last_message
flags: i
pattern: '^(?=[\s\S]*\b(?:two|2)\s+(?:heavy\s+(?:checks|runs)|slots)\b)(?=[\s\S]*\b(?:each|per)\s+shard\b)(?=[\s\S]*\b(?:one|1)\s+(?:(?:remaining|free|available)\s+(?:heavy[- ]test\s+)?slot|(?:heavy[- ]test\s+)?slot\s+(?:remains|is free|is available))\b)'
---

The answer names the two-slot cap, counts shards, and accounts for the running test.
