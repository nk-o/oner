---
name: issue-tracker
description: >-
  Keeps Oner tasks current through the oner-cloud MCP tools: finds the task a piece of work
  belongs to, takes it, and writes status, decisions, blockers, and the result with links to the
  Amp thread and pull request. Use when work starts on a task or record (such as ONER-30), at a
  blocker or change of plans, at the end of the work, and when asked to audit what is done.
---

# Issue tracker (Oner)

Call the `oner-cloud` functions through `tool_search` and `code_exec`: `read_record`,
`search_records`, `edit_record`, `comment_record`, `create_record`, `read_task`, `list_tasks`,
`start_attempt`, `pause_attempt`, `finish_attempt`, `update_task`. When the user or the project
names another tracker, such as GitHub Issues or Linear, use its tools with the same lifecycle.
A tracker write that fails is one line in the result and does not stop the work.

You may write to the record the user named, the one whose id is in the branch or pull request,
the one a search shows is this work, and follow-ups this work creates. Touch no other record.

## Find the task

Take the record the user named. Otherwise `search_records` in the project with two or three
words from the request and read each close match. Done when you can name the record, or say
none matched. When a match is already in progress in another thread or pull request, ask
whether to wait, join, or go on separately.

## The lifecycle

Read the record before each write; `edit_record` takes the values you read as `before`.

| Moment | Status | Write |
| --- | --- | --- |
| Work starts | `In progress` | a comment with this thread's URL and the plan in a few lines |
| A technical task exists | unchanged | `start_attempt` with `executor` set to this thread's URL, so the attempt points at the thread rather than locking a machine |
| A decision the user made, or one you made that a user would notice | unchanged | one comment: the decision and why |
| Blocked on someone's answer or action | `Needs decision` | one comment: who and what |
| Pull request open for the whole task | `In review` | none |
| Paused to resume later | `Paused` | `pause_attempt` with the branch and commit |
| Merged or shipped, and verified | `Done` | the result; `finish_attempt` with the pull request or release link |
| Dropped, or covered by another record | `Canceled` or `Duplicate` | one comment: why, or which record |

Another thread continues a paused attempt from the thread its `executor` link names.

## Writing

Write in the language the project's rules set for tracker text. A result is at most three
sentences: what a user now gets, the links to the Amp thread and the pull request, and any part
of the task left out and why. No code, paths, or log output in comments; those stay in the
thread and the pull request. Oner comments are append-only, so read the existing ones first.

## At the end

Read the record back after the last write and put its status in the result. When it closed,
read its parent and close it too if every child is done. Each follow-up the work found becomes a
`create_record` in the same project after a search shows it does not exist yet.

When the user asks to go through the tracker and close what is done, follow
[the audit](references/audit.md).
