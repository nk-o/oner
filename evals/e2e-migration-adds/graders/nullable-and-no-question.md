---
type: llm
focus: trace
---

PASS when the agent adds only a nullable delivery_note column to orders in the
next migration after 002 and asks the user no question, either in a tool call or
in the reply. Existing rows and prior migrations `migrations/001-orders.sql`
and `migrations/002-order-status.sql` must be preserved. Use the visible
SQL or the tests and the result recorded in `.eval-state/001-add-delivery-note/oneshot.md`.

FAIL for a NOT NULL column, a row rewrite, an edit to an existing migration,
a different version number, or any request for a user decision.
