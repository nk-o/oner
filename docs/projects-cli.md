# Oner Projects from a terminal

Run `oner` to open the app. The `oner projects` commands work directly on the same store
with the app closed. Run `oner projects --help` for the fields and values each command accepts. If the
command is outside PATH, run the installed `~/.local/bin/oner` or the checkout's
`node bin/oner.mjs`.

Run `oner projects list`. Match the workspace name, project and repository link. Use its
full `id` as `project`, even when a short name looks unique. Team ids include the destination.
Copy `team` and `writer` from the same entry for writes. If the team has no writer, use
`identify` with project, team and the person's chosen display name, then list again.
A read-only project needs Team access. Only change access on request.

All other commands take one JSON object on standard input and return JSON. Use a quoted
here-document or send JSON directly from a process. Do not put task content in arguments.
For example, to create and read a personal task, use a fresh UUID from
`node -p 'crypto.randomUUID()'` in place of the sample.

```sh
oner projects create --stdin <<'JSON'
{"project":"personal","operation":"b04c9123-a376-4c87-870a-bf744dd18cd1","title":"Review receipts"}
JSON
oner projects read --stdin <<'JSON'
{"project":"personal","uuid":"b04c9123-a376-4c87-870a-bf744dd18cd1"}
JSON
```

| Command | Fields in addition to the project and any team write fields |
| --- | --- |
| search | Optional `query` matches words in the id, title or description. Use `all:true` to include completed, archived and agent records. |
| read | An exact displayed `id`, stable `uuid` or native `reference` such as `oner:<uuid>`. Returns the record, comments and attachments. |
| create | `operation`, `title`, optional `description` and `kind` (`task` by default). The operation becomes the record UUID. The record starts at `To do`. |
| edit | `operation`, `uuid`, `before` and `changes`. Supply each changed field's original value, e.g. `"before":{"assignee":null},"changes":{"assignee":"Alex"}`. Take a new `status`, `kind`, `bucket` or `assignee` from `allowed`. |
| comment | `operation`, `uuid` and `text`. A comment is appended once. |
| retry | The original team `operation`. Checks its receipt and attempts pending or blocked delivery. |
| register | Team issue `uuid` and a short `goal` from the owning repository. Links a technical task to `oner:<uuid>` without starting it or changing its human assignee. |

The responses to `list`, `search` and `read` hold `allowed`, the exact values a write accepts for
`status`, `kind` and `bucket`. Anything else is refused, another letter case included. `search`
and `read` add `assignee`. When Personal has no such list, any name works. The `review` bucket
is the app's To sort list. Work that waits for a review gets the `In review` status and stays in
its bucket.

A record in the `archive` bucket is archived. A task, bug or idea moves there 30 days after its
`closedAt`, with its status, dates and comments unchanged. A main task with open subtasks stays
out, and so do documents and references. Edit `bucket` to `archive` to archive a record sooner, or
from `archive` to another bucket to restore it. A restored task stays out. Setting an open status
also restores the record.

For an Oner issue this table sets the status. When only your attempt is dropped and the issue
still stands, go back to its earlier status, or to the closest one in `allowed`.

| Moment | `status` |
| --- | --- |
| Recorded, with no plan to do it yet | `Backlog` |
| Planned and not started | `To do` |
| Work started, its open pull request covers only part of the issue, or a review sent it back for rework | `In progress` |
| The author's work on the whole issue is done and waits for a review, a merge or a check of the result. For code, once the pull request that closes the issue opens | `In review` |
| Work is not done and cannot go on without someone's answer or action | `Needs decision` |
| Work stopped for now and will resume | `Paused` |
| Merged or shipped, and verified | `Done` |
| The issue will not be done | `Canceled` |
| Another issue covers it | `Duplicate` |

Reads use the local copy. Add `"refresh":true` to search or read to fetch team changes first.
A failed refresh, warning or uncertain match is insufficient evidence to create a new issue.
Use the UUID after lookup. The same displayed id can exist in several projects.
A team task's `reference` follows a moved issue within that workspace and returns its
current project id. Check the destination before editing. The technical task stays in
its original repository. Like the app, a queued comment follows a move within the workspace
only when both projects allow delivery. Access a private record filed under a team project
through `personal`. It stays local.

Use a new lowercase UUID per change. Keep the input and operation in private run state until
confirmed. Repeat an interrupted request with identical input. A successful write exits 0
with `state: confirmed`. Read back the result. Invalid input exits 2. Other unconfirmed
writes exit 1.

* `pending` means the submission is saved locally. Retry in the same workspace after reconnecting.
  For a pending registration repeat `register`, then refresh the returned team task.
* `blocked` means check the error, connection, permissions and writer before retrying.
  Never send the text to a different project or tracker to work around a refusal.
* `conflict` identifies fields changed by another writer. Read the current record and review
  both versions. To resolve a team edit, send a new edit with fresh before values, a new
  operation, and the returned `replace` and `replacesOperation`. Personal edits need only
  the new edit.

Use the workspace task commands for agent assignments, checks, attempts and handoffs.
Only the human outcome, its status and result belong in Projects.
