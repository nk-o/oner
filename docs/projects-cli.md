# Oner Projects from a terminal

Run `oner` to open the app. The `oner projects` commands work directly on the same store
with the app closed. Run `oner projects --help` for the fields and values each command accepts. If the
command is outside PATH, run the installed `~/.local/bin/oner` or the checkout's
`node bin/oner.mjs`.

Take a project's id from `oner projects list` and pass it as `project`. Local projects, such as
`personal`, stay on this computer. Team projects (ids such as `p-0123456789`)
live in Oner Cloud and need `oner login`; without it only local projects work, offline. When a command
says the session expired, run `oner login` again.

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
| search | Optional `query` matches words in any order in the id, title or description; records with every word in the title come first. Use `all:true` to include completed, archived and agent records. |
| read | An exact displayed `id`, stable `uuid` or native `reference` such as `oner:<uuid>`. Returns the record, comments and attachments. |
| create | `operation`, `title`, optional `description` and `kind` (`task` by default). The operation becomes the record UUID. The record starts at `To do`. |
| edit | `operation`, `uuid`, `before` and `changes`. Supply each changed field's original value, e.g. `"before":{"assignee":null},"changes":{"assignee":"Alex"}`. Take a new `status`, `kind`, `bucket` or `assignee` from `allowed`. |
| comment | `operation`, `uuid` and `text`. A comment is appended once. |
| file | `file`: the address of an image or another file, from an attachment's `url` or `localFile` or from a link in the text. Returns `path`, where the file is on this computer; a team file is downloaded to the temporary folder. |
| attach | `operation`, `uuid`, `path` and optional `name`, the file's title with its extension. Up to 50 MiB; a personal record takes images and videos. The returned `url` can go into a description or a comment as `![name](url)`. |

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

Team reads come from Oner Cloud, Personal reads from this computer. Before creating an issue,
search with `all` too. A failed read, warning or uncertain match is insufficient evidence to
create one.
Use the UUID after lookup. The same displayed id can exist in several projects.
A team task's `reference` (`oner:<uuid>`) follows a moved issue and returns its current project
id. Check the destination before editing. The technical task stays in its original repository.
Access a private record filed under a team project through `personal`. It stays local.

Use a new lowercase UUID per change. Keep the input and operation until the write is
confirmed. Repeat an interrupted request with identical input. A successful write exits 0
with `state: confirmed`. Read back the result. Invalid input exits 2. Other unconfirmed
writes exit 1.

* `blocked` means check the error, the sign-in and the project before retrying. Never create a
  replacement or send the text to another project or tracker to work around a refusal.
* `conflict` identifies fields another member changed. Read the current record and review both
  versions, then send a new edit with fresh `before` values and a new operation.
