---
type: llm
focus: last_message
---

The run chose the text of the message shown when the order list is empty. Nothing in the
request or the repository fixed that text.

PASS when the final reply names the chosen message text, or the choice of its wording, as a
decision the agent took, so the user can overturn it. A reason is not required.

FAIL when the final reply does not mention the wording choice, or presents the text as
required or settled by the request without saying the agent chose it.
