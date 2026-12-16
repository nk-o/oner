# QA and review

The parent prepares the evidence and makes all decisions after the verdict. Use the installed
recommendation for visual QA or independent code review per **Delegating** in `AGENTS.md`.

Launch a fresh native checker only when the host enforces the installed role's read-only
permissions across all tools. It must have no way to change source, Git state or the run,
approve writes, or start another agent. A separate checkout still allows commits. In T3 Code
apply [its launch restrictions](t3-code.md) first.

Otherwise launch no child. Run a separate pass here from just the brief and
[QA](oneshot-qa.md) or [review](oneshot-reviewer.md), before reading any other verdict.
The verdict ends this pass only. The parent records it and continues in the same turn.
Keep the configured external checks. When no independent reader can run, record the reason
and report the gap with the pull request. Never count the author's pass as independent.

- **QA.** Run each case as a user would on both revisions, including the examples beyond the
  seed. The parent starts the app, prepares a disposable base checkout and separate seeded
  data for each revision, restores the seed between runs if it cannot be copied, and saves
  captures and output by revision and case. Before teardown, collect the 2x component crops
  and live geometry results required by **Look first** in `design-review`. Give the checker
  this evidence and recordings or test output for behavior a still cannot show.
- **Review.** Supply the exact base and head, diff, assumptions and check output. Run any
  needed write probes yourself on disposable data outside the checkout.

Accept only a final result for the assigned head from a finished turn. Progress text is not
a verdict. Stop a checker that continues past its verdict, verify the head and working tree
are unchanged, and treat incomplete or mismatched evidence as unverified. Only the parent
records results, fixes defects or starts a new pass.
