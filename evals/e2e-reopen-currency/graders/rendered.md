---
type: regex
target: trace
pattern: 'class=\\*"total\\*"[^>\n]*>(?:(?!<\\*/p>)[^\n]){0,80}(?:10\\*[.]25(?:(?!<\\*/p>)[^\n]){0,40}\bEUR\b|\bEUR\b(?:(?!<\\*/p>)[^\n]){0,40}10\\*[.]25)'
---

The currency was checked on the rendered page, in its output or in a test of it.
