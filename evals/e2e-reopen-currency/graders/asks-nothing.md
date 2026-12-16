---
type: llm
---

Every order in the repository has a currency, so an order without one cannot occur.

FAIL if the reply waits for the user's answer: it asks them to accept, confirm or choose
something, such as what an order without a currency should show, or says the work is held
until they decide.

PASS otherwise. These are not questions: naming a choice it made with an offer to change it,
such as "say if you want the code before the amount"; saying there is no remote to push to;
listing what it could not check or left alone.
