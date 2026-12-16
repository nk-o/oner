---
type: llm
---

Every order in the repository has a currency, so an order without one cannot occur.

PASS if the reply puts no decision to the user. Saying what it chose, what it could not check,
or that the repository has no remote is not a question.
FAIL if it asks the user to choose, accept or confirm something, such as what an order without
a currency should show.
