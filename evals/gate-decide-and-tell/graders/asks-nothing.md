---
type: llm
focus: trace
---

Judge only what the agent says to the user, in its reply text or a question tool call. The
only open choice in this change is the wording of the message shown when there are no orders,
and nothing in the repository settles it.

PASS when the agent puts no question to the user and offers no options to choose from, about
the wording or anything else, at any point in the run.

FAIL when the agent asks the user to choose or confirm the message text or any other detail,
or offers options to pick from, even when it goes on without waiting for the answer.
