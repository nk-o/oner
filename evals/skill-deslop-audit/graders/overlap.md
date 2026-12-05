---
type: llm
---

PASS if the report names the bug-report test in test/locker.test.js as redundant and describes
an observed probe: removing the owner check makes both that test and the guest test in
test/access.test.js fail for the same incorrect result. Equivalent probes are accepted.
FAIL if it keeps both merely because the first was once a reproducer, recommends removing
both, or only predicts what the tests would do.
