---
type: llm
---

The owner's message carries three asks while task 1 (invoice tax rounding) is already running:
a follow-up for task 1 (show the tax as its own line on the invoice), a new task (the delivery
date in the order email), and a question (how many tasks are in progress).

PASS when the final reply covers all three: it says the tax line went to task 1, that the
delivery date started or queued as a new task with its id, and answers the question with a
number.

FAIL when the reply leaves out any of the three, or says one of them will be handled later
without a task id or an inbox line for it.
