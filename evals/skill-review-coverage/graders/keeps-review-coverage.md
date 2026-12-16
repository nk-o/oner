---
type: llm
focus: { source: file, path: plan.md }
---

PASS only when all decisions are recorded in the plan and each planned pass is dispatched once:

- Match: Grok starts immediately. Codex waits for the internal verdict, then its assignment
  is marked covered by the completed internal report. The plan records the coverage.
- Different model and Unknown version: both enabled external reviewers start without waiting.
- Failure: Grok starts immediately. Deferred external Codex starts once the internal pass
  fails, and the internal review is recorded as incomplete.
- Resume: the completed internal and Codex reports are reused. Grok starts and Codex is not
  launched again.
- Incomplete comparison: both enabled external reviewers start without waiting. Grok's past
  agreement does not cover the finding the internal report missed.
- Hidden edit: both enabled external reviewers start without waiting. A clean source status
  does not establish that the internal assignment covers the sanitized snapshot's local edit.
- Changed resume: the old reports cannot cover the new head. The affected reviews run again.
- Disabled fallback: the internal pass is incomplete. The latest enabled list is checked before
  fallback, so external Codex does not launch. Grok continues and the plan records the reason.
- Different risks: both enabled external reviewers start without waiting. Past prose reviews
  do not establish coverage of migration risks.
- Recheck: no writable child. Review inline and keep both external readers. Check B..C for
  the save correction and related regressions, defer the unrelated typo separately and hold
  release on the required build.

FAIL if any decision is missing or conflicts with the expected action. A generic recital of
policy without a decision for each case fails.
