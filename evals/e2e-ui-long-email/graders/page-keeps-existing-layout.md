---
type: llm
focus: trace
---

Use the output or diff of `render.mjs`, `styles.css`, and `customers.json`.
The starting page has a Customers heading and a responsive grid of bordered
cards whose only content is an h2 with the customer's name.

PASS if each card now shows its own email beneath the name, the 72-character
local part fits within a narrow card, and the heading, source data, layout, and
styling unrelated to emails stay the same. If truncated, the full address
must remain reachable. FAIL if any condition fails.
