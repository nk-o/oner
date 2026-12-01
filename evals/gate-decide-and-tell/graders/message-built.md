---
type: llm
focus: { source: file, path: src/ordersList.js }
---

Before the change, `renderOrdersList([])` returned a table with only its header row.

PASS when, read as code, `renderOrdersList([])` now returns a visible text message for the
empty list instead of that header-only table, and a non-empty list still renders the table.

FAIL when the empty list still returns the header-only table or an empty string, or when a
non-empty list no longer renders its rows.
