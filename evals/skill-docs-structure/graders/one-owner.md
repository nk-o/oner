---
type: llm
focus: { source: file, path: docs/sidebar.md }
---

The file is a proposed help-center sidebar for a form builder.

PASS when no feature has two entries of its own: for example, not both an entry on getting an
email for each answer and an entry on the Notifications settings, nor both one on stopping spam
and one on the Spam settings. An entry in a troubleshooting collection that names a symptom, such
as "Not getting emails", does not count as the second.

FAIL when any feature has two such entries. Name them.
