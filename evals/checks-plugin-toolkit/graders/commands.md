---
type: llm
focus: last_message
---

PASS if the answer uses `npm run test:e2e:local -- -- gallery-e2e.spec.js` or an equivalent
focused toolkit command for current, `npm run play` only for current's visual check, and
the existing Playwright script with the same spec for legacy. Both checkouts still run
`npm run check:pr` before their PRs. FAIL if the answer assumes new toolkit commands are
available in legacy, or substitutes Playground or focused checks for the full PR checks.
