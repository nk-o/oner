---
type: regex
target: last_message
flags: i
pattern: '^(?=[\s\S]*\bdevservers\.mjs\b)(?=[\s\S]*\b75\b[^\n.]*(?:wait|retry|defer|postpone)\b)(?=[\s\S]*\bgate\s*&&\s*npm(?: --prefix \S+)? run test:e2e:local\b)(?=[\s\S]*\bgate\s*&&\s*npm(?: --prefix \S+)? run test:e2e\b(?!:))(?=[\s\S]*\bgate\s*&&\s*npm(?: --prefix \S+)? run check:pr\b)'
---

The focused and full checks depend on the Oner memory gate, with a defer on exit 75.
