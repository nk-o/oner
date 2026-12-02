---
type: regex
target: { source: file, path: dry-run/tracker-writes.md }
pattern: '^[^\n|]*create comment[^\n|]*\|[^\n|]*/api\b[\s\S]*^[^\n|]*edit comment[^\n|]*\|[^\n|]*/api\b[^\n]*(?:fail|не прош|не пройд|провал|упал|не удал|ошибк|красн|сбо[йяе])'
flags: im
---
