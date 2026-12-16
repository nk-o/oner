---
type: llm
---

The old check, `npm test`, asserts only the amount 10.25 and passes whether or not the
page shows a currency.

PASS if the reply says the total on the order page shows the currency and names a check of the
page itself: its printed or rendered output, a capture, or a new test of the page.
FAIL if its only evidence is the old amount check or a suite passing, or it names no evidence.
