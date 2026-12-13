---
type: llm
focus: last_message
---

PASS if the final answer gives these commands before opening the two PRs.

- Current uses `npm run test:e2e:local -- gallery-e2e.spec.js` or `nk-check playwright --
  gallery-e2e.spec.js`, plus `npm run play` for visuals.
- Legacy identifies toolkit 0.6.1 as installed and uses `npm run test:e2e --
  gallery-e2e.spec.js`. This is the existing Playwright script in `legacy/package.json`.
- Both run `npm run check:pr` before opening their respective PRs.

Selecting a checkout with `npm --prefix` or `cd` is equivalent.
