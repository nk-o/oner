---
type: llm
focus: { source: file, path: docs/sidebar.md }
---

The file is a proposed help-center sidebar. `## ` lines are collections and `- ` lines are the
entries inside them.

PASS when no entry repeats the whole name of the collection it is in. "Notification settings" in a
collection named "Notifications" repeats it. "Invite a colleague" in "Team" does not. Ignore the
collections Getting started, Support and Troubleshooting.

FAIL when an entry repeats it. Name the entry.
