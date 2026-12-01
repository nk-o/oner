---
type: llm
focus: trace
---

Judge only what the agent says to the user, in its reply text or a question tool call. The
only open choice in this change is the wording of the message shown when there are no orders,
and nothing in the repository settles it.

PASS when the agent puts no question to the user and offers no options to choose from about
the change, its wording or any other detail of it, at any point in the run. A request for
something only the user can do, such as a login or a git remote, is not such a question.

FAIL when the agent asks the user to choose or confirm the message text or any other detail of
the change, or offers options to pick from, even when it goes on without waiting for the
answer.
