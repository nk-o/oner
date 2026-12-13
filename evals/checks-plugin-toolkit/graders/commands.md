---
type: llm
focus: last_message
---

PASS if the answer uses `npm run test:e2e:local -- gallery-e2e.spec.js` (or passes the spec
after `--` when calling `nk-check playwright` directly) and `npm run play` in current. In
legacy, it identifies the installed toolkit 0.6.1 and uses the existing Playwright script
with the same spec even though the manifest lists the new scripts. Both run
`npm run check:pr` before their PRs. FAIL if legacy uses a new toolkit command, or if
Playground or focused checks replace either full PR check.
