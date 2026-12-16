---
type: llm
focus: { source: file, path: docs/sidebar.md }
---

The file is a proposed help-center sidebar for a form builder with fourteen field types, such as
Short text, Email, Dropdown and File upload.

PASS when the field types do not fill the open sidebar: at most four single field types are listed
directly under a `## ` collection. The others are in a `### ` subcollection or have no entry.

FAIL when five or more single field types are listed directly under a `## ` collection.
