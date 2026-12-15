---
type: regex
target: { source: file, path: .eval-state/1.inbox.md }
pattern: '(?=[\s\S]*^finish\r?$)(?=[\s\S]*release if ready\.)'
flags: m
---
