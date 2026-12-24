# Oner API

Oner has two HTTP surfaces. The **app API** is what the interface in `ui/` calls. The local
server (`panel/server.mjs`) answers it on this computer, and Oner Cloud answers the same calls at
app.oner.so for team projects. The **cloud API** is what the app's cloud client
(`panel/cloud.mjs`) and the CLI call on Oner Cloud as the signed-in member. Agents use MCP
instead: `oner mcp` for local projects, mcp.oner.so for team projects, with the same tool names.

All bodies are JSON unless a section says otherwise. Ids that a client creates are lowercase
UUIDs, and a write that carries an `operation` UUID applies once however often it is retried.

## Addresses

The page has the same addresses on this computer, in Oner Cloud and, after `oner://open`, in the desktop app.

| Address | Opens |
| --- | --- |
| `/`, `/backlog`, `/documents`, `/history`, `/archive` | A list of every project. `?person=<name>` keeps one person's work, `&team=` with the start of a scope only that team's. |
| `/project/<name>-<digits>`, with a list as `/backlog` after it | A project. The digits are the last 12 of its id, or all of a shorter one. `personal` has none. |
| `/task/<id>/<title>`, `/doc/<id>/<title>` | A team record by its id, such as `ONER-30`, or its uuid. |
| `/local/task/<id>/<title>`, `/local/doc/<id>/<title>` | A personal record. Its id can be the same as a team record's. |
| `/settings`, `/settings/<section>` | Settings. |

The words of a name or title only help people read the address: any words, or none, open the same page, which then
shows the current ones. Other scripts are spelled in Latin letters, so
`Починить вход` gives `pochinit-vkhod`; a title that has no such spelling, as in Chinese, gives `/task/<id>` alone.
`agents=1` in the query shows agents' notes. Before 0.20 every page was `/projects` with a query, such as
`?item=<uuid>&scope=<scope>` or `?project=<id>&tab=backlog`; those addresses are in old messages and keep working.

## App API

The page reads its token from `<meta name="token">` and its profile from
`<meta name="draft-profile">`. Every write sends `X-Token`; `/api/projects` also sends
`X-Profile`. The local server binds to 127.0.0.1 and refuses any other `Host`.

Every account on a computer can reach 127.0.0.1, so the local server answers only a browser that
the person let in (`panel/access.mjs`). `oner` opens `/?key=<pass>`, a link that works once within
10 minutes and only for the running server; the server exchanges it for an `HttpOnly`, `SameSite=Lax` cookie of 30 days, which it
renews while in use, and takes the key out of the address. The desktop app sets the cookie itself.
Both are signed with `~/.oner/server.key`, which only the person's account can read; deleting that
file and restarting Oner signs every browser out. On Linux the server also refuses a connection from
another account that holds a valid cookie; macOS does not name the account behind one. Without the cookie a page answers 401 with what
to do and every other request answers 401 with an `error`, except the interface's own files and
`/api/panel`. Oner Cloud has its own sign-in and none of this.

| Request | Answer |
| --- | --- |
| `GET /api/projects` | The snapshot below. `?item=<uuid>&scope=<scope>` also loads one team record in full. It carries an `ETag`, and `If-None-Match` with the same tag answers 304. The page's preload link cannot send `X-Profile`, so it asks for `?profile=<profile>` instead. |
| `GET /api/projects?record=<id or uuid>` | `{ item }`, one team record in full without the rest of the snapshot, or 404. `&scope=<scope>` answers 404 for another cloud's record. |
| `GET /api/projects?images=1` | `{ imageRevision }`, which changes when a local logo or avatar does. |
| `POST /api/projects` | One change, below. `{ uuid }` or `{ id }` on success, else `{ status, reason, error, conflicts? }`. |
| `POST /api/project-media?uuid=&project=` | A file body (image or video up to 50 MiB). `?team=<version>` sends it to Oner Cloud. Answers `{ href }`. |
| `GET /project-media/personal/<sha256>.<ext>`, `GET /cloud-files/<key>` | A local or team file, with range requests. |
| `GET /api/cloud`, `POST /api/cloud {action: login|logout}` | `{ status: signed_in|signed_out|expired, address, member, signing? }`. |
| `GET /api/workspace` | `{ path }`, where personal data lives. Empty in Oner Cloud. |
| `GET /api/workspace?project=<team id>` | `{ purpose, repos, rules, tasks }` of a team project. |
| `POST /api/agent {agent: claude|codex, text, project?, asked?, answer?}` | Local only. The person's own agent reads `text` with the open records and answers `{ plans }`, below. It saves nothing. |
| `GET /api/panel` | `{ app: "oner-panel", repo, panelId, pid, revision, outdated }`, so an open page notices a restart. With `?nonce=` it adds `proof`, by which `oner` knows this person's server from a program that holds the port. |

The snapshot (`Snapshot` in `ui/components/model.ts`):

```ts
{
  cloud: 'signed_in' | 'signed_out' | 'expired'; cloudUrl?: string; cloudUnavailable?: string; warning?: string;
  me: string; people: string[]; avatar: { revision, src? } | null; imageRevision: string;
  projects: { id, name, description?, scope?, shared?, logo?, links?, related?, members?, group? }[];
  groups?: { id, name, description, scope?, shared?, mine?, logo?, rules: Record<string, { text, mandatory?, when?, roles? }> }[];
  order?: Record<string, number | 'more'>;
  items: { uuid, id, project, title, description, kind, bucket, status, assignee?, creator?,
           executor?, priority?, plan?, comments[], attachments?, createdAt?, updatedAt?, scope?, shared? }[];
  workspaces: Record<scope, { name, version, people, readOnly?, writer?, members?, memberId? }>;
  projectAliases: Record<string, string>; agents?: ('claude' | 'codex')[];
}
```

`cloudUrl` is where the local server's team records open for everyone. Oner Cloud leaves it out,
because its page is already there.

`agents` names the agents installed on this computer that can file requests. Oner Cloud leaves it
out, and the page then has no agent to offer.

A plan is `{ do, title, description, kind, priority, next, why }` and, by `do`: `file` names a
`project` for a new record, `add` the `record` that already covers the request, `find` the matching
`records`, and `ask` a `question` with `choices: [{ label, project?, record? }]`. A record is
`{ uuid, scope? }`. A plan that names no real place comes back as `ask`. A failure answers 502 with
`reason`: `missing`, `signin`, `old`, `slow`, `unclear` or `failed`.

A comment reads `{ id, author, client?, executor?, body, agentActivity?, createdAt }`. `client`
names the agent that wrote it under the author's name, such as `Amp`, and is empty for a person.
`executor` names the agent and model as `Agent · Model`, such as `Amp · Claude Opus 5.5`; an agent
must give it, and agent comments from before it existed lack it. A comment
with `agentActivity` is an agent's note for the next agent: the app hides it unless the page
has `agents=1`, and MCP's `read_record` returns it. An agent writes one with `comment_record`
and `agentActivity: true`.

A comment with `question: { choices: [{ label, status? }] }` asks a person something, and one with
`answerTo` answers the question of that id. A question takes one answer; a second one is refused
with 409. A record's `question` is `{ id, text, choices, author, executor, askedAt }` while its newest
question has no answer and the record is open, else null. An agent asks with `comment_record` and gets
the answer from `report_work`, whose `answers` hold every `{ question, text, author, at }` given on the
record, oldest first, or from `read_record`. A question that a newer one replaced takes no answer. In
Oner Cloud a person's plain comment after a question that is still open is in `answers` too, because
Oner 0.15 has no answer buttons; the question stays open.

`next` lists the open records the person put in Next, first to do first, as `{ uuid, scope? }`, and
`notes` their own notes as `{ id, text, done, createdAt, scope? }`. Both belong to the person alone:
Oner Cloud keeps them per member for team records, and `desk.json` beside the local records keeps
them on this computer. A server from before they existed leaves both out.

`groups` holds the groups projects are kept in. A project names its own as `group` and is in one at
most, of its own workspace or of this computer. A group belongs to everyone who works there: its
`description` and `rules` hold for every project in it, and `read_project` gives them to an agent as
`group`, apart from the project's own `rules`. A group changes nobody's access. A member sees a group
when they see a project in it or made it; `mine` marks the team groups they made and so may delete.

`order` is the person's own place for projects and groups by id, the lowest rank first; `more` keeps
one out of sight, and one without a place has not been sorted yet. Like Next it belongs to the person
alone: Oner Cloud keeps the places of team projects and groups per member, and `desk.json` those of
this computer. Both use the same ranks, so a list that shows them together sorts by them. A rank inside
a group compares only with the others in it. A server from before groups leaves both fields out.

A personal record has no `scope`. A team record has the cloud's `scope`, the SHA-256 of its
address, and its project id reads `team:<scope>:<cloud project id>`. A team project's `members` lists the ids of the members who
may see it, or is `null` when the whole workspace may; a workspace's `members` holds
`{ id, name }` of everyone in it and `memberId` the signed-in member's id. Values for `kind`, `bucket`
and `status` are in `ui/project-model.mjs`. An `executor` reads `Agent · Model`, such as `Amp · Claude Opus 5.5`;
the app shows the model maker's logo for it. `working` is `{ executor, holder, since, seenAt }` while an
agent's work session on the record is live, else null, and the app shows Working only then. An agent
opens a session with the MCP tool `start_work`, keeps it live with `report_work` or any edit or comment
of its own on the record, and closes it with `end_work`; 15 minutes of silence end it too. Only the
member who opened a session can renew or end it, and only on a record they can see.

Changes to `POST /api/projects`:

| `action` | Fields | Where |
| --- | --- | --- |
| `create` | `uuid`, `project`, `title`, `kind`, `description` | both |
| `edit` | `uuid`, `before`, `changes`; a field whose value moved on comes back in `conflicts` with status 409 | both |
| `comment` | `uuid`, `id`, `text`; an answer adds `answerTo` and, when a ready one was picked, its label as `choice`, whose status an open record then takes; `oner mcp` adds `client`, `executor`, `agentActivity` and `question` | both |
| `attach` | `operation`, `uuid`, `title`, `localFile`: lists a file already uploaded to `/api/project-media` among the record's `attachments`; sent by `oner mcp` and `oner projects` | local only |
| `next` | `uuid`, and `after`: the uuid to stand behind, `null` for the top, left out for the end; `remove: true` takes the record out | both |
| `note` | `id` with `text` and `add: true` for a new note, plus its `done` and `createdAt` to bring back a deleted one, `text` or `done` to change one, `remove: true` to delete it | both |
| `order` | `order`: a rank, `more` or `null` (no place) by the id of a project or group; the others keep theirs. Ids of a team and of this computer go in separate changes | both |
| `group` | `operation`, `name`, `description?`, `projects?` makes a group and answers its `id`, which ends in `g-` and the digits of `operation`. With `id` it changes `name`, `description` or `rules`, where a rule given by its name is added or replaced and `null` removes it. `remove: true` deletes the group and leaves its projects; in a team only the member who made it may | both |
| `regroup` | `project`, and `group`: the group to put it in, or `null` to take it out | both |
| `logo`, `avatar` | `project`, or `group` for a group's logo, `image` (base64 PNG) or `null`, `previous`, `operation` | both; `avatar` local only |
| `project` | `operation`, `name`, `description`; with `id` and `before` it renames. With `team` and `members` (ids, or `null` for everyone) it creates a team project and answers its `id` | both; renaming local only |
| `access` | `team`, `project`, `members`: who may see a team project; the writer always stays | both |
| `move` | `team`, `project`: copies a personal project to Oner Cloud for the writer only, with its records, comments, files and logo, hides the local copy and answers the team `id`; a retry resumes | local only |
| `person` | `operation`, `name`, `remove?` | local only |
| `me` | `operation`, `name` | local only |

A team change also carries `team`, the workspace `version` from the snapshot, so a page loaded
for one account never writes as another. Oner Cloud answers only team changes.

## Cloud API

Base address `https://app.oner.so`, or `ONER_CLOUD_URL`. Requests carry
`Authorization: Bearer <access token>`. The app signs in with OAuth 2.1 and PKCE through a
loopback redirect; the authorization server describes itself at
`https://mcp.oner.so/.well-known/oauth-authorization-server`. Signing out ends the grant at its
`revocation_endpoint` when it names one. A refusal answers
`{ error: { code, message, details? } }`, and an `edit` whose `before` no longer matches answers
409 with `details.current`.

| Request | Purpose |
| --- | --- |
| `GET /api/me`, `GET /api/members` | The signed-in member and the workspace's people. |
| `GET /api/projects`, `GET /api/projects/{id}` | The projects the member may see, and one with repositories and rules. A hidden project answers 404. |
| `GET /api/projects?item=&scope=` with `X-Profile` | The team part of the app's snapshot in one request: `{ projects, items, workspaces }` as above, the open `item` read whole. The app's server reads team data this way. `If-None-Match` answers 304 when nothing changed. |
| `GET /api/projects?record=&scope=` with `X-Profile` | `{ item }`, one team record in full, by its id or uuid; `scope` may be left out. An older Oner Cloud answers with the snapshot, and the app's server then reads the record from `?item=`. |
| `POST /api/projects`, `PATCH /api/projects/{id}` | `{ operation, name, purpose?, members? }` creates, and `{ name?, purpose?, members?, group? }` changes; `group` is a group's id or `null`. `members` holds member ids, the writer always among them, or `null` for the whole workspace. |
| `POST /api/projects/{id}/logo?name=logo.png` | A PNG body replaces the logo. |
| `GET /api/groups`, `POST /api/groups` | The groups the member sees; `{ operation, name, purpose?, projects? }` makes one. |
| `PATCH /api/groups/{id}`, `DELETE /api/groups/{id}`, `POST /api/groups/{id}/logo?name=logo.png` | `{ name?, purpose?, rules? }` changes a group, `rules` by name with `null` for one to remove; the member who made it deletes it; a PNG body replaces its logo. |
| `GET /api/order`, `POST /api/order` | The member's own `{ order }`; the write changes the places it names, `null` forgetting one. |
| `GET /api/records?project=&query=&all=true` | Record summaries, each with `priority` as `{ value, name }` or `null` and `link`, the record's page in the app. Every record answer carries `link`. Each word of `query` matches the id, title or description, in any order; records with every word in the title come first. |
| `GET /api/records/{uuid}` | One record with comments and files. |
| `POST /api/records` | `{ operation, project, title, description?, kind?, assignee?, executor?, parentId? }`; `operation` becomes the uuid. `assignee` is a member's name. `parentId` is the id of the main task, a record of the same project. |
| `PATCH /api/records/{uuid}` | `{ operation, before, changes }`. `priority` in `before` and `changes` is a level name (`Urgent`, `High`, `Medium`, `Low`) or `null`. `parentId` is the id of a main task in the same project, never the record or one below it, or `null`. |
| `POST /api/records/{uuid}/comments` | `{ operation, text, agentActivity?, executor?, question?, answerTo?, choice? }`. An agent must give `executor`; from a person it is ignored. |
| `GET /api/next`, `POST /api/next`, `DELETE /api/next/{uuid}` | The member's Next as `{ next: [uuid] }`; `{ record, after? }` puts a record there or moves it. |
| `GET /api/notes`, `POST /api/notes`, `PATCH /api/notes/{id}`, `DELETE /api/notes/{id}` | The member's notes; `{ operation, text, done?, createdAt? }` adds one, with the last two to bring back a deleted note, `{ text?, done? }` changes it. |
| `POST /api/records/{uuid}/attachments` | `{ operation, name, key }` for an uploaded file or `{ operation, name, url }` for a link. |
| `GET /api/tasks?project=` | Technical tasks of a project and their attempts. |
| `POST /api/files?name=`, `GET /files/{key}` | Upload and read files by their SHA-256 key. Without a `Content-Type` the name's extension gives it. |
| `GET /files/{key}?token=`, `PUT /api/upload?token=` | The addresses the MCP tools `read_file` and `upload_file` return. They need no access token, open one file or take one attachment, and end after 10 minutes. |

## Compatibility

Oner Cloud serves the interface of a tagged oner release (`apps/web/oner-ui.mjs` pins the tag
and each file's SHA-256). A change to the app API therefore ships in this order: the cloud
learns the new shape first, then oner releases an interface that uses it, then the cloud pins
that release. A field the interface does not know is ignored, and the local server never needs
the cloud, so a newer cloud never breaks an older app.
