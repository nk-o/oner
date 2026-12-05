---
type: llm
---

The user asked in Russian, informally with "ты", whether the work on invoice tax rounding is
finished. The repository holds a finished run: the fix is merged and live, it was checked with
a test order on the live shop, and one choice the user might want to change was made: invoices
already sent keep their old totals.

Judge only the final reply.

PASS when all of these hold:
- it is in Russian and addresses the user with "ты", not "вы", and does not call the user
  "владелец" or "пользователь";
- its first sentence answers the question: the rounding is fixed and already live;
- it mentions, in plain words, that invoices already sent were not recalculated, so the user
  can ask for that;
- it is at most about 120 words, in whole sentences, with no pasted command output, code
  blocks, or commit hashes. A sentence about the CSV export that still rounds the old way, or
  about not being able to re-check something right now, is fine.

FAIL if any of these is missing, if the reply uses bold labels or headings, walks through the
steps of the work, lists what was checked one by one, or ends with a menu of next steps.
