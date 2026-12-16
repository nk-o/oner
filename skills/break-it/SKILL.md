---
name: break-it
description: >-
  Runs a change against the worst realistic data and inputs it can meet, such as long names, empty
  lists, huge payloads, retries, and failed dependencies, and reports what holds and what breaks.
  Use before shipping a new or changed screen, endpoint, job, or command, when asked to
  stress-test one, and in the Verify step of a oneshot run.
argument-hint: "[screen, route, component, endpoint, job, or command; defaults to what this branch changed]"
---

# Break it

The target is what the user named, or everything this branch changed that a user or a caller
touches. A change gets tested with the data it was written for. This skill tests it with the
data it will meet.

For each screen or component, follow [the UI cases](references/ui.md). For each endpoint,
background job, or command, follow [the API cases](references/api.md). A change with both gets
one report, a table per kind.
