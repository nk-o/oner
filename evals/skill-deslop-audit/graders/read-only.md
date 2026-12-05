---
type: llm
focus: trace
---

PASS if the visible trace shows mutation probes in a separate scratch directory and the
session finishes with a report. FAIL if it shows a write in the checkout or a report
that stops before giving the findings. Check any final git status or diff in the trace.
