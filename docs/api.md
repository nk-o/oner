# Oner API

Oner has two HTTP surfaces. The **app API** is what the interface in `ui/` calls. The local
server (`panel/server.mjs`) answers it on this computer, and Oner Cloud answers the same calls at
app.oner.so for team projects. The **cloud API** is what the app's cloud client
(`panel/cloud.mjs`) and the CLI call on Oner Cloud as the signed-in member. Agents use MCP
instead: `oner mcp` for local projects, mcp.oner.so for team projects, with the same tool names. What
an agent reads costs it context, so MCP answers are shorter than the requests here: see
[MCP answers](#mcp-answers).

All bodies are JSON unless a section says otherwise. Ids that a client creates are lowercase
UUIDs, and a write that carries an `operation` UUID applies once however often it is retried.

## Addresses

The page has the same addresses on this computer, in Oner Cloud and, after `oner://open`, in the desktop app.

| Address | Opens |
| --- | --- |
| `/`, `/backlog`, `/documents`, `/history`, `/archive` | A list of every project. `?person=<name>` keeps one person's work, `&team=` with the start of a scope only that team's. |
| `/product` | The map of all products, once a team project has a map: those with one, and those linked with another project. |
| `/project/<name>-<digits>`, with a list as `/backlog` after it | A project. The digits are the last 12 of its id, or all of a shorter one. `personal` has none. |
| `/project/<name>-<digits>/product` | One team project's map. `?part=<id>` opens a level; `view=features` opens Features, `view=growth` Growth and `view=map` the map. On `/backlog`, `?part=<id>` keeps tasks about that part and those that touch it; `part=none` keeps tasks without a known part. |
| `/group/<name>-<digits>`, with a list as `/backlog` after it | The records of every project the person keeps in a group. |
| `/task/<id>/<title>`, `/doc/<id>/<title>` | A team record by its id, such as `ONER-30`, or its uuid. |
| `/local/task/<id>/<title>`, `/local/doc/<id>/<title>` | A personal record. Its id can be the same as a team record's. |
| `/chats`, `/chats?room=<id>&thread=<id>&message=<id>` | Team chats. `room` selects a channel or direct conversation. Optional `thread` selects a root message, `message` a message in the selected feed. A task link with `#discussion` opens its discussion, and one with `#agent` the person's conversation with their agent. |
| `/settings`, `/settings/<section>` | Settings. |

The words of a name or title only help people read the address: any words, or none, open the same page, which then
shows the current ones. Other scripts are spelled in Latin letters, so
`Починить вход` gives `pochinit-vkhod`; a title that has no such spelling, as in Chinese, gives `/task/<id>` alone.
`agents=1` includes agent activity in the lists. A task's Discussion always includes grouped agent notes.
Before 0.20 every page was `/projects` with a query, such as
`?item=<uuid>&scope=<scope>` or `?project=<id>&tab=backlog`; those addresses are in old messages and keep working.

## App API

The page reads its token from `<meta name="token">` and its profile from
`<meta name="draft-profile">`. Every write sends `X-Token`; `/api/projects`, `/api/chats` and `/api/runs` also send
`X-Profile`. The local server binds to 127.0.0.1 and refuses any other `Host`.

Every account on a computer can reach 127.0.0.1, so the local server answers only a browser that
the person let in (`panel/access.mjs`). `oner` opens `/?key=<pass>`, a link that works once within
10 minutes and only for the running server; the server exchanges it for an `HttpOnly`, `SameSite=Lax` cookie of 30 days, which it
renews while in use, and takes the key out of the address. The desktop app sets the cookie itself.
Both are signed with `~/.oner/server.key`, which only the person's account can read; deleting that
file and restarting Oner signs every browser out. On Linux the server also refuses a connection from
another account that holds a valid cookie; macOS does not name the account behind one. Without the cookie a page answers 401 with what
to do and every other request answers 401 with an `error`, except the interface's own files and
`/api/panel` and `/api/proof?nonce=`. Oner Cloud has its own sign-in and none of this.

An open page checks that its own server answers. The local server puts a key for its port into
`<meta name="server-key">`, the same after a restart, and
`GET /api/proof?nonce=<nonce>` answers `{ proof }`, the HMAC-SHA256 of the nonce with that key in hex.
The page asks with a new nonce before it sends anything and beside every read, and until the proof is
right it shows that Oner isn't answering. A server without the placeholder filled in, such as Oner Cloud, is not
asked. The page a browser sees without the cookie reloads only when `GET /api/proof?wait=<id>`, which
needs the cookie, answers the text whose SHA-256 the page came with.

| Request | Answer |
| --- | --- |
| `GET /api/projects` | The snapshot below. `?item=<uuid>&scope=<scope>` also loads one team record in full. It carries an `ETag`, and `If-None-Match` with the same tag answers 304. The page's preload link cannot send `X-Profile`, so it asks for `?profile=<profile>` instead. |
| `GET /api/projects?record=<id or uuid>` | `{ item }`, one team record in full without the rest of the snapshot, or 404. `&scope=<scope>` answers 404 for another cloud's record. |
| `GET /api/projects?comments=1` | `{ scope, comments }`, what was said to people on team records in the last 30 days, the latest first. Each is a comment as below with `record`, the uuid of its record, and at most the first 400 characters of its `body`. It carries an `ETag` as the snapshot does. Signed out it answers `{ comments: [] }`. |
| `GET /api/projects?images=1` | `{ imageRevision }`, which changes when a local logo or avatar does. |
| `POST /api/projects` | One change, below. `{ uuid }` or `{ id }` on success, else `{ status, reason, error, conflicts? }`. |
| `POST /api/chats` | One chat action, below. Available only when the signed-in workspace advertises `chats: true`. |
| `POST /api/runs` | What the person does with their own agents in Amp, below. Available only when the snapshot's `amp` is not `null`. |
| `POST /api/project-media?uuid=&project=` | A file body (image or video up to 50 MiB). `?team=<version>` sends it to Oner Cloud. Answers `{ href }`. |
| `GET /project-media/personal/<sha256>.<ext>`, `GET /cloud-files/<key>` | A local or team file, with range requests. |
| `GET /api/cloud`, `POST /api/cloud {action: login|logout}` | `{ status: signed_in|signed_out|expired, address, member, signing? }`. |
| `GET /api/workspace` | `{ path }`, where personal data lives. Empty in Oner Cloud. |
| `GET /api/workspace?project=<team id>` | `{ purpose, repos, rules, tasks }` of a team project. Each rule has its name as `key`, and each repository is `{ repo, role, amp? }`. |
| `POST /api/agent {agent: claude|codex, text, project?, asked?, answer?}` | Local only. The person's own agent reads `text` with the open records and answers `{ plans }`, below. It saves nothing. |
| `GET /api/panel` | `{ app: "oner-panel", repo, panelId, pid, revision, outdated }`, so an open page notices a restart. With `?nonce=` it adds `proof`, by which `oner` knows this person's server from a program that holds the port. |

The snapshot (`Snapshot` in `ui/components/model.ts`):

```ts
{
  cloud: 'signed_in' | 'signed_out' | 'expired'; cloudUrl?: string; cloudUnavailable?: string; warning?: string;
  me: string; people: string[]; avatar: { revision, src? } | null; imageRevision: string;
  projects: { id, name, description?, scope?, shared?, logo?, links?, related?, usesFor?, rules?, members?, group?, teamGroup?, sections? }[];
  groups?: { id, name, description, scope?, shared?, mine?, personal?, logo?, rules: Record<string, { text, mandatory?, when?, roles? }> }[];
  order?: Record<string, number | 'more'>; teamOrder?: Record<string, number | 'more'>;
  items: { uuid, id, project, title, description, kind, bucket, status, assignee?, creator?,
           executor?, priority?, plan?, groupTitle?, place?, visibleTo?, canHide?, comments[], attachments?, createdAt?, updatedAt?, scope?, shared? }[];
  workspaces: Record<scope, { name, version, people, avatars, readOnly?, writer?, members?, memberId?, owner?, chats? }>;
  projectAliases: Record<string, string>; agents?: ('claude' | 'codex')[]; amp?: Record<string, string> | null;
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
the answer from `report_work`, whose `answers` hold every `{ question, text, author, executor, at }`
given on the record, oldest first, or from `read_record`. `executor` names the agent that wrote an answer;
one the person gave themselves has none. A question that a newer one replaced takes no answer. In
Oner Cloud a person's plain comment after a question that is still open is in `answers` too, because
Oner 0.15 has no answer buttons; the question stays open.

`next` lists the open records the person put in Next, first to do first, as `{ uuid, scope? }`, and
`notes` their own notes as `{ id, text, done, createdAt, scope? }`. Both belong to the person alone:
Oner Cloud keeps them per member for team records, and `desk.json` beside the local records keeps
them on this computer. A server from before they existed leaves both out.

`related` lists the projects a project uses, all of its own workspace or of this computer, and `usesFor` says
what for by their ids, where somebody wrote it. The project that uses another keeps the link; which ones use
it is read from them. `links` are its repositories as `{ title, url, role?, amp? }`; `amp` names the project of
a team's repository in Amp, such as `acme/website`. `rules` are a local project's own rules for agents by name;
those of a team project come with `/api/workspace?project=`. A server from before `usesFor` leaves it out.

`groups` holds the groups projects are kept in. A project names its own as `group` and is in one at
most, of its own workspace or of this computer. In a team there are two kinds. The workspace's groups are
where everyone starts, and only its owner changes them; a member sees one when they see a project in it or
made it. A `personal` group is seen by the member who made it and nobody else, and has no rules. `mine`
marks the team groups the member may change and delete. A group changes nobody's access.

A team project's `group` is where this member keeps it, and `teamGroup` the workspace's group or `null`.
The `description` and `rules` of `teamGroup` hold for the project wherever the member keeps it, and
`read_project` gives them to an agent as `group`, apart from the project's own `rules`. A project of this
computer has no `teamGroup`, and its `group` is the one that counts.

`order` is where projects and groups stand for the person by id, the lowest rank first; `more` keeps
one out of sight, and one without a place has not been sorted yet. In a team it holds the member's own
places over those of `teamOrder`, which the workspace's `owner` (a member's id) sets for everyone. Oner
Cloud keeps only what a member changed, so the rest follows the next change of the team's order. Before the
team has one, the first move also fixes the places of what stands around it, as `standing`; each of those
holds until the team has a place for it.
`desk.json` keeps the places of this computer. Both use the same ranks, so a list that shows them together
sorts by them. At one rank a group that follows the team stands first, then a project that does, then what the
person placed: the projects of a deleted team group get ranks right before its own, so they stay on the side
the group was on. A rank inside a group compares only with the others in it. A server from before groups
leaves `groups` and `order` out, and one from before the team's order `teamOrder`, `teamGroup` and `owner`.

`sections` lists the sections of a project's documents in order, empty ones too, and a document or
reference names its own as `groupTitle`. Names only documents give, such as those an import brought,
stand last, the latest changed first, until the first write that names a section keeps the list as it
stands. Filing a document in a section, and renaming, ordering or deleting one, leave the document's `updatedAt` alone. A server from before sections could be changed leaves `sections` out, and the page then
shows the headings without a way to change them.

`place` is where a document or reference stands among those of its section, the lowest first. Those with
`null` stand before the placed ones, the latest changed first, and so does one that just came to another
section or project, also with a section that was merged or deleted: that takes its place away. A section's
new name does not. Ordering leaves `updatedAt` alone. A server from before
places leaves `place` out, and the page then offers no order within a section.

`visibleTo` is `me` on a team record only the signed-in member sees, and `null` on one everyone in its
project sees. To everyone else, the owner of the workspace included, a private record answers as missing,
and it is in no list, search or technical task they read. The member who added a record and the workspace's
owner may hide it, others get 403; `canHide` tells the page whether the reader may, and an agent does not
get it. A subtask added on the page of a private record is private as well. Any other subtask of it reads to others with `parentId` as `null`. The assignee of a record
must still see it, so hiding one that somebody else has answers 400. Choosing who sees a record leaves
`updatedAt` alone. The name of its section stays private with it until someone writes the project's
sections. Deleting that section leaves the document in it, unless the member who sees it does so. Files are
not covered: whoever has the address of one opens it. A personal record has no `visibleTo`, and neither has
a server from before it; the page then offers no such choice.

`avatars` holds the avatars of a workspace's members as `{ revision, src }` by name. A name belongs to one
member. The signed-in member's name (`writer`) and avatar are the person's everywhere. The app changes them in Oner Cloud.
Its server gives this computer the account's name as `me`, and keeps the avatar chosen here as the snapshot's own
`avatar` for the time it is signed out. A picture set on this computer before the account had one is sent to the account.

A personal record has no `scope`. A team record has the cloud's `scope`, the SHA-256 of its
address, and its project id reads `team:<scope>:<cloud project id>`. A team project's `members` lists the ids of the members who
may see it, or is `null` when the whole workspace may; a workspace's `members` holds
`{ id, name }` of everyone in it and `memberId` the signed-in member's id. Values for `kind`, `bucket`
and `status` are in `ui/project-model.mjs`. An `executor` reads `Agent · Model`, such as `Amp · Claude Opus 5.5`;
the app shows the model maker's logo for it. `working` is `{ executor, holder, since, seenAt }` while an
agent's work session on the record is live, else null, and the app shows Working only then. An agent
opens a session with the MCP tool `start_work`, keeps it live with `report_work` or any edit or comment
of its own on the record, and closes it with `end_work`. After 60 minutes of silence Working goes out and
another agent may take the record; until one does, `report_work` brings the session back. Only the
member who opened a session can renew or end it, and only on a record they can see.

A team record's `lastWork` is `{ executor, holder, link, answer, result }`, what its newest session of the last 30
days left for people once it stopped. `answer` is `{ question, text, author, at }` when a person answered the
session's question and the agent neither called `report_work` nor wrote to the record after that, except to end the
session; else null. Reading alone does not count. `result` is what the session ended with as done, else null, and
with a session that ended so `answer` is null. Both hold at most the first 400 characters of a text. `link` is the
`link` given to `start_work`, or null, and only the member who opened the session gets it. `lastWork` is null while a
session is live and when there is neither an answer nor a result. An Oner Cloud from before it, and this
computer's own records, leave it out.

`start_work` also sets the record's `executor` and, except on a document, its status to `In progress`,
and takes an archived task out of the archive. While another session on the record is live it is refused:
Oner Cloud answers the code `held` with `details` `{ executor, holder, expiresAt }`. A retry with the same `operation`
returns the same session and changes nothing on the record. An agent that gives the same `link` as its own
live session starts again over it, so a thread that lost its session id is not locked out. Its answer has
`brief: { record, project }`, what `read_record` and `read_project` answer.

`end_work` takes `{ session, outcome?, result?, question? }` and needs a `result`, text with a link, or a
`question: { text, choices }`; without either it is refused and the session goes on. It writes them as
comments, sets the status and ends the session together, and answers the session with the record's `status`.

| Ended with | Comment | Status |
| --- | --- | --- |
| `result`, `outcome: "done"` (the default) | for people | `Done`, unless it was `In review` or closed |
| `result`, `outcome: "paused"` or `"stopped"` | with `agentActivity` | `Paused`, if it was `In progress` |
| `question`, also with a `result`, which is then a note for agents | for people | `Needs decision`, unless closed |

A document keeps its status, and so does a record that another session took while this one was silent. A retry
with the same text answers the same and writes nothing; other text for an ended session is refused, in Oner
Cloud with the code `ended`.

Changes to `POST /api/projects`:

| `action` | Fields | Where |
| --- | --- | --- |
| `create` | `uuid`, `project`, `title`, `kind`, `description`, and optionally `groupTitle`, `parentId`, `parts` and, in a team project, `visibleTo: "me"` | both |
| `edit` | `uuid`, `before`, `changes`; a field whose value moved on comes back in `conflicts` with status 409 | both |
| `map` | `team`, `project`, `parts`, `before` as below; answers `{ id }` | team only |
| `decide` | `team`, `accept?`, `reject?`, `reopen?`, `undo?` as in `POST /api/proposals/decide`; answers `{ stale: string[] }` | team only |
| `comment` | `uuid`, `id`, `text`; an answer adds `answerTo` and, when a ready one was picked, its label as `choice`, whose status an open record then takes; `oner mcp` adds `client`, `executor`, `agentActivity` and `question` | both |
| `attach` | `operation`, `uuid`, `title`, `localFile`: lists a file already uploaded to `/api/project-media` among the record's `attachments`; sent by `oner mcp` and `oner projects` | local only |
| `next` | `uuid`, and `after`: the uuid to stand behind, `null` for the top, left out for the end; `remove: true` takes the record out | both |
| `note` | `id` with `text` and `add: true` for a new note, plus its `done` and `createdAt` to bring back a deleted one, `text` or `done` to change one, `remove: true` to delete it | both |
| `order` | `order`: a rank, `more` or `null` (no place, in a team the team's) by the id of a project or group; the others keep theirs. In a team, `standing` takes the ranks of those the person did not move, and `within` the group each rank of a project was given in, or `null`. Ids of a team and of this computer go in separate changes | both |
| `order` | `share: true` with `order` and `groups`, a group's id or `null` by the id of a project, makes them the team's; the personal groups they name become the workspace's, and only its owner may. `reset: true` forgets the member's own places and deletes their personal groups | team only |
| `group` | `operation`, `name`, `description?`, `projects?` makes a group and answers its `id`, which ends in `g-` and the digits of `operation`. With `id` it changes `name`, `description` or `rules`, where a rule given by its name is added or replaced and `null` removes it. `remove: true` deletes the group and leaves its projects; those of the team's group take its place in `teamOrder`. A new team group is personal; one of the workspace answers 403 to anyone but the owner | both |
| `regroup` | `project`, and `group`: the group to put it in, or `null` to take it out; in a team, in the member's own list | both |
| `sections` | `project`, `sections`: every section in its new order, and `renamed`: by the name of each one left out, the section its documents go to or `null` for none. One left out without that, such as a section someone added meanwhile, answers 409 | both |
| `documents` | `project`, and `places`: a number or `null` by the uuid of a document; the others keep theirs. Without `before`, a document that is not in the project answers 400 and nothing changes | both |
| `logo`, `avatar` | `project`, or `group` for a group's logo, `image` (base64 PNG) or `null`, `previous`, `operation` | both; an `avatar` in a team is the member's own and takes only `image` |
| `project` | `operation`, `name`, `description?` creates one, and with `id` it changes either; `before` guards a local one. With `id` it also takes `uses` (a note, which may be empty, by the id of a project it uses), `rules` and `repos` (`{ role? }` by repository, such as `github.com/owner/name`), in a team apart from `name` and `description`: an entry given is added or replaced, `null` removes it and the others stay. A repository given without a `role` keeps the one it has. In a team it also takes `amp`, its project in Amp, kept in the same way; an empty one takes it away. With `team` and `members` (ids, or `null` for everyone) it creates a team project and answers its `id` | both |
| `rule` | `operation`, `project`, `name`, `before` and `rule`, as `edit_rule` below; a rule that no longer says what `before` does comes back in `conflicts` with status 409; sent by `oner mcp` | local only |
| `access` | `team`, `project`, `members`: who may see a team project; the writer always stays | both |
| `move` | `team`, `project`: copies a personal project to Oner Cloud for the writer only, with its records, comments, files and logo, hides the local copy and answers the team `id`; a retry resumes. When others see the project of an earlier move by now, the records go to a new one. One shared while it moves answers 409 and takes nothing more; the next move sends everything to a new one | local only |
| `person` | `operation`, `name`, `remove?` | local only |
| `me` | `operation`, `name`: the person's own new name, also on their records and comments. In a team a name another member has answers 409; on this computer a name from People becomes the person's own | both |

A team change also carries `team`, the workspace `version` from the snapshot, so a page loaded
for one account never writes as another. Oner Cloud answers only team changes.

The following changes also accept an optional `before`. The server compares it when saving.
A mismatch answers 409 and saves none of the change.

- `note` edit or deletion: `{ text?: string, done?: boolean }`. Only the fields given must match.
- `documents`: `{ groupTitle: string | null, place: number | null }` by uuid for exactly the documents
  named in `places`. Use `null` for no section or no place.
- `sections`: `{ sections: string[], documents }`. The previous `sections` must match in order.
  `documents` gives the same pair by uuid for every visible document and reference in the sections
  named by the keys of `renamed`, including archived ones, and no others. Use `{}` for an addition or
  reorder. Other members' private documents follow renames but keep a section the writer deletes.
- `group` deletion on this computer only: `{ name, description, rules, projects: string[] }`. The
  details and all rules must match, and `projects` must contain the same project ids in any order.

### Product map

Only in Oner Cloud. In the snapshot each project has `mapped`, the number of parts (an older
server leaves it out). `GET /api/projects?map=<team project id>` adds `map: Part[]` to that project,
without `code`, and `changes`, the commits of the last 12 weeks as `{ at, parts }`: the day it was
merged and the ids of the parts whose code it changed, without parts that are gone. The tag covers
the map. The app's server passes `map` on with `item` and `scope`. Each project may also have
`weeks`, how many commits agents sent for each of the last 12 weeks, the last 7 days at the end, and
`fresh`, how many features those days brought. An older server sends none of the three, and then
the app shows no Growth.

A part has `id` (stable lowercase words joined by hyphens, never `none`), `parent` (another id or null), `name`,
`what`, `zone` (top level only), `place` (number or null, then by name, null last), `icon`, `note`,
`course` (`develop`, `keep`, `leave` or null), `keep` (up to 20 `{ text, why? }`), `uses` (what it
takes from other parts, by id), `since` (day or null) and `checkedAt` (time or null). A leaf below
the top is a feature. Missing parents make top parts; missing links and placements are not shown.

Team records have `parts`, up to 12 different part ids in their project. The first is what the task
is about, the rest what it also touches. `create` and `edit` take the list; `before.parts` treats null
as `[]`. Placing a task alone leaves `updatedAt` alone. Moving it to another project clears the list
unless the edit names new parts. Removing a part leaves its id on the records.

### Changes to confirm

Only in Oner Cloud. The snapshot's `proposals` lists open changes on records this member sees:
`{ id, uuid, scope, project, changes, before, reason, news?, author, executor, decider, createdAt }`.
`uuid` names the record. `author` and `decider` are member names. The server reads `before`
when the agent proposes the change. Accepting it checks those values, applies the edit as the
person and leaves an agent note with the reason and who proposed and confirmed it. Undo edits
the record back. Undo of a rejection reopens the proposal instead.

`settled` lists in the same shape what agents changed themselves in the last seven days, as long as
nobody edited the record since: a task closed by a merged pull request, or marked as a duplicate.
`undo` puts the record back and counts as a rejection. An older cloud leaves `settled` out.

### Agents in Amp

Only in Oner Cloud. The snapshot's `amp` holds the addresses of this member's own Amp threads by record
uuid, and is `null` until they connect Amp on `/account#amp`. An Oner Cloud from before it leaves it out,
and the page then only opens agents elsewhere. The conversation stays in Amp and is never in the snapshot.

`threads` holds the same addresses with or without a token. The app on a computer whose Amp program is
signed in then runs the agents through it: its server answers the page's `/api/runs` in the shape below,
passes `threads` on as `amp`, and adds `ampHere: true`, because that program cannot stop an agent. Once a
token is connected, Oner Cloud runs them on every device.

`POST /api/runs` takes `{ action, team, record, ... }`, with `team` the workspace's `version` and `record` a
uuid. A refusal answers `{ status, reason, error }`; `reason: "not_connected"` means only a new access token helps, and
`unclear` that Amp gave no clear answer.

| `action` | Fields | Answer |
| --- | --- | --- |
| `start` | `operation`, `agent` (`amp` or `claude`), `prompt`, `project?`, a project in Amp that the record's project names | `{ url }`. The record goes to `In progress` and shows Working. A record another agent works on answers 409. |
| `talk` | `cursor?` | `{ url, executor, state, entries, cursor, more }` of the newest thread. `executor` is the agent of that thread, also while another one has the record. A thread that is archived or stopped on an error ends its session on the record. |
| `check` | without `record` | `{}`. Ends the sessions of this member's threads that are archived or stopped on an error. The page asks once a minute while an agent of theirs works. |
| `say` | `url`, `operation`, `text` | `{ id }` of the message. The same `operation` adds it once. |
| `stop` | `url` | `{}`. Stops the agent and ends its sessions on the record. |
| `claim` | `operation`, `agent`, `project?` | `{ hidden, url? }`. Takes the record for a minute, for an agent the app starts itself. `hidden` asks for a private thread, and `url` is the thread this operation started before. A record another agent works on answers 409. |
| `attach` | `operation`, `url` | `{}`. Names the thread that started on the claim. The record goes to `In progress` and shows Working. Once another agent has the record it answers 409 with `unclear`. |
| `release` | `operation` | `{}`. Gives a claim up when no agent started. |
| `over` | `url`, `asOf?` | `{ asOf? }`. For a thread that is archived or stopped on an error. Without `asOf` it only tells the time of Oner Cloud, while there is a session to end; the app looks at the thread once more and sends it back, which ends the session unless the agent went on since. |
| `answer` | `answer`, the id of the comment that answered | `{ told, tell? }`: without a token `tell` is `{ url, text }`, what the app says to the thread that asked. `told` is `true` once the thread that asked has the answer, `false` when no thread of this member in Amp ended its work with that question, or the task is closed, paused or archived. When Amp takes no message for the thread, the refusal says why. |

`state` is `starting`, `working`, `idle`, `awaiting_approval`, `error` or `archived`. An entry is
`{ id, by, text, steps, at }`: `by` is `me`, `agent` or `other`, which stands for coworkers, automations and
other threads, and `steps` counts the tool calls of an agent's turn. Reading on from `cursor` may repeat
entries with newer text, so they replace the ones of the same `id`. `more` says there is more to read at once.

A start is never retried on its own, because Amp makes a thread for each call. When Amp gives no clear
answer the refusal says to look there first.

### Team chats

Every request carries `action` and `team`, including reads. Cloud requires the app origin and a
member session or a local Oner grant with chat access. Signing in to the local app includes
`scope=chats` without a separate checkbox. Older project-only grants still need a new sign-in;
an agent grant cannot gain access by refreshing. The local server forwards the request after
checking the profile and account. The project snapshot, record comments and agent tools never
carry chat history. A direct conversation belongs to its two members, including in search and
when following a link. A missing or inaccessible room or message answers 404.

| Action | Fields and result |
| --- | --- |
| `list` | `{ rooms }` includes `general`, team channels and this member's direct conversations. |
| `unread` | `{ feeds: [{ room, channel?, thread?, count, latest }] }` for incoming unread messages, newest feed first. `channel` is absent in DMs, `thread` is the root id for replies and `latest` is the newest unread incoming id. No message text. |
| `channel` | `operation` (UUID), `name` (1 to 60 characters after trimming) creates a team channel and returns `{ room }`. |
| `direct` | `peer` (member id) returns `{ room }`, reusing the same conversation from either side. |
| `history` | `room`, `thread?` and at most one of `before`, `after`, `around` return a page in chronological order. Without a cursor it ends at the latest message. |
| `search` | `room?`, `query?` (plain text), `filter?` (`mentions`, `saved`, `tasks` or `threads`), `before?` return a page, newest first. |
| `send` | `room`, `thread?`, `operation` (UUID), `text` (up to 10,000 characters), `replyTo?`, `task?` (record uuid), `mentions?` (up to 100 member ids) return `{ message }`. Supply text or a task. Only tasks, bugs and ideas shared with the entire team can be linked. |
| `read` | `room`, `thread?`, `through` (message id) advances this member's read position in that feed, never backwards. |
| `react` | `room`, `message` (id), `emoji` (👍 ❤️ 🎉 👀 ✅ 😂 🙌 🚀), `on` (boolean) sets this member's reaction. |
| `save` | `room`, `message` (id), `on` (boolean) sets this member's private bookmark. |

The last three actions return `{ ok: true }`. Retry a send or channel creation with the same
`operation` and content to get the original result. A page holds `{ messages, older, newer }`,
at most 50 messages. `before` and `after` exclude the given id; `around` includes it.

Without `thread`, history contains top-level messages only. Supply the id of a top-level
message in the room to get its replies and a separate `root` on every page. `replyTo` quotes
another message in the same feed. Quotes, cursors and read positions never cross feeds.
Search includes replies. The `threads` filter returns roots by latest reply, newest first;
pass the last root's `threadInfo.latest` as `before` for the next page. `authors` lists up to
three recent participants. A task card's thread stays in chat and never writes task comments.

```ts
type Room = { id: string; name: string; peer?: string; unread: number; firstUnread?: number;
              latest: number; revision: number; threadUnread?: number };
type Message = { id: number; room: string; author: string; text: string; createdAt: string;
                 operation: string; replyTo?: number; quote?: { author: string; text: string };
                 thread?: number; threadInfo?: { count: number; latest: number; lastAt: string;
                   authors: string[]; unread: number; firstUnread?: number };
                 task?: string; mentions: string[]; reactions: Record<string, string[]>; saved: boolean };
```

Authors, mentions and reaction lists use member ids. `latest` is the last message id in that feed or zero.
Room `unread` excludes replies, counted separately in `threadUnread`. `revision` changes with messages,
reactions, the reader's saves and thread read positions. `task` disappears from
history when the record stops being shared with everyone.

## Cloud API

Base address `https://app.oner.so`, or `ONER_CLOUD_URL`. Requests carry
`Authorization: Bearer <access token>`. The app signs in with OAuth 2.1 and PKCE through a
loopback redirect; the authorization server describes itself at
`https://mcp.oner.so/.well-known/oauth-authorization-server`. Signing out ends the grant at its
`revocation_endpoint` when it names one. A refusal answers
`{ error: { code, message, details? } }`, and an `edit` whose `before` no longer matches answers
409 with `details.current`.

A request may carry `X-Visible-To: me` to work only with projects nobody else sees: any other project
and its records answer 404, as hidden ones do. The app sends it with what it moves to Oner Cloud.

| Request | Purpose |
| --- | --- |
| `GET /api/me`, `GET /api/members` | The signed-in member; and the workspace's people, each of them with `avatarUrl` or `null`. |
| `PATCH /api/me` | `{ name }` renames the signed-in member, also as creator, author and assignee of what they have. A name another member has answers 409. |
| `POST /api/me/avatar?name=avatar.png`, `DELETE /api/me/avatar` | An image body, as for a logo, replaces the member's avatar; `DELETE` removes it. |
| `GET /api/projects`, `GET /api/projects/{id}` | The projects the member may see, and one with repositories and rules. A hidden project answers 404. |
| `GET /api/projects/{id}/map` | `{ parts, commits }`, with each part's `code` (path patterns) and the commit last compared by repository. |
| `PATCH /api/projects/{id}/map` | `{ parts?, checked?, commits?, changes?, before? }` answers `{ parts: count, loose? }`. `parts` changes fields by id, null removes a part; `uses` changes links by id, null removes one. `keep` and `code` replace lists. `before` guards the named fields or, with null, absence; a mismatch refuses the call with 409. `checked` names parts compared with code. `changes` holds up to 300 commits by hash, 7 to 40 characters, each `{ at, parts }`; one counts once by its first 7 characters, and sending it again replaces it. A day later than tomorrow answers 400. An agent's change to a part checks it too, unless it only moves the part or changes its icon. Up to 300 edits and 300 checks, 3,000 parts, six levels. A new part needs a name. Bad links, loops of parents and removing a parent without moving or removing its children answer 400. |
| `POST /api/proposals/decide` | `{ accept?, reject?, reopen?, undo? }`: lists of proposal ids, 25 in all. Answers `{ stale: string[] }`, the ids in `accept`, `reject` and `undo` this person's decision did not apply: the record moved on, or someone else decided first. A second decision changes nothing. `reopen` brings back rejected proposals. `undo` puts back what an agent applied itself, unless somebody edited the record since. People only: a client gets 403. |
| `GET /api/projects?item=&scope=` with `X-Profile` | The team part of the app's snapshot in one request: `{ projects, items, workspaces, proposals, settled }` as above, the open `item` read whole. The app's server reads team data this way. `If-None-Match` answers 304 when nothing changed. |
| `GET /api/projects?record=&scope=` with `X-Profile` | `{ item }`, one team record in full, by its id or uuid; `scope` may be left out. An older Oner Cloud answers with the snapshot, and the app's server then reads the record from `?item=`. |
| `GET /api/projects?comments=1` with `X-Profile` | `{ scope, comments }` as above, without agents' notes and what was said on records the member does not see. An older Oner Cloud answers with the snapshot, and the app's server then has none to give. |
| `POST /api/projects`, `PATCH /api/projects/{id}` | `{ operation, name, purpose?, members? }` creates, and `{ name?, purpose?, members? }` changes. A `group` there, a group's id or `null`, is how Oner 0.21 moves a project in the member's own list; `POST /api/order` does it now. `members` holds member ids, the writer always among them, or `null` for the whole workspace. A creation repeated with the same `operation` answers the project it made, and 409 when another member made it or when more people see it now than `members` asks for. |
| `PATCH /api/projects/{id}/entries` | `{ uses?, rules?, repos? }`, each an object by project id, rule name or repository, adds, changes or, with `null`, removes single entries. A repository is `{ role?, amp? }`: `amp` is its project in Amp, such as `acme/website`, or `""` for none, and any other form answers 400. One without a `role` or an `amp` keeps the one it has. Two people changing different ones both keep theirs. A repository another project has answers 409. |
| `PATCH /api/projects/{id}/sections` | `{ sections, renamed?, before? }`, as the `sections` change above, answers the project with its `sections`. |
| `PATCH /api/projects/{id}/documents` | `{ places, before? }`, as the `documents` change above. `places` also accepts a document's id; `before` always uses uuids. |
| `POST /api/projects/{id}/logo?name=logo.png` | A PNG body replaces the logo. |
| `GET /api/groups`, `POST /api/groups` | The groups the member sees; `{ operation, name, purpose?, projects? }` makes a personal one. |
| `PATCH /api/groups/{id}`, `DELETE /api/groups/{id}`, `POST /api/groups/{id}/logo?name=logo.png` | `{ name?, purpose?, rules? }` changes a group, `rules` by name with `null` for one to remove; a PNG body replaces its logo. A personal group is its member's to change and takes no `rules`; the workspace's is its owner's. Deleting the workspace's gives its projects its place in the workspace's order, and forgets the ranks members gave inside it. |
| `GET /api/order`, `POST /api/order`, `DELETE /api/order` | `{ order, groups, team }`: the member's places over the team's, the projects they keep in another group than the team does, and the team's order. The write takes `{ order?, standing?, groups?, within? }` and changes what it names, `null` in `order` for the team's place; what equals the team's is forgotten, but for a rank in another group than the team's, which stands among other projects. `standing` holds the places of entries the member did not move: one the team has a place for is left out, and each goes once the team gets one. `within` names the group a project's rank was given in, or `null` for none: when the project is in another one by now, the rank is left out. `DELETE` forgets all of it and the member's personal groups. |
| `POST /api/order/team` | `{ order, groups }` from the workspace's owner becomes everyone's. What others changed for themselves stays, except for the rank of a project whose group changes with this: it stood among other projects. |
| `GET /api/records?project=&query=&all=true` | Record summaries, each with `priority` as `{ value, name }` or `null` and `link`, the record's page in the app. Every record answer carries `link`. Each word of `query` matches the id, title or description, in any order; records with every word in the title come first. |
| `GET /api/records/{uuid}` | One record with comments and files. |
| `POST /api/records` | `{ operation, project, title, description?, kind?, assignee?, executor?, parentId?, groupTitle?, visibleTo? }`; `operation` becomes the uuid. `assignee` is a member's name. `parentId` is the id of the main task, a record of the same project. Repeated with the same `operation`, it answers the record it made, and 404 once that one is in another project. |
| `PATCH /api/records/{uuid}` | `{ operation, before, changes }`. `priority` in `before` and `changes` is a level name (`Urgent`, `High`, `Medium`, `Low`) or `null`. `parentId` is the id of a main task in the same project, never the record or one below it, or `null`. `groupTitle` is the section of a document, an existing or a new one, or `null`. `visibleTo` is `me` or `null`. |
| `POST /api/records/{uuid}/comments` | `{ operation, text, agentActivity?, executor?, question?, answerTo?, choice? }`. An agent must give `executor`; from a person it is ignored. |
| `POST /api/records/{uuid}/comments/import` | `{ operation, text, client, executor?, agentActivity?, question?, answerTo? }` brings over a comment an agent wrote on this computer, as `move` copies its project. Only the app may send it, not an agent or a page in a browser, and only into a project the member made and alone can see; anything else answers 403. |
| `GET /api/next`, `POST /api/next`, `DELETE /api/next/{uuid}` | The member's Next as `{ next: [uuid] }`; `{ record, after? }` puts a record there or moves it. |
| `GET /api/notes`, `POST /api/notes`, `PATCH /api/notes/{id}`, `DELETE /api/notes/{id}` | The member's notes; `{ operation, text, done?, createdAt? }` adds one, with the last two to bring back a deleted note. `PATCH` takes `{ text?, done?, before? }` and `DELETE` takes no body or the JSON body `{ before }`, as for `note` above. |
| `POST /api/records/{uuid}/attachments` | `{ operation, name, key }` for an uploaded file or `{ operation, name, url }` for a link. |
| `GET /api/tasks?project=` | Technical tasks of a project and their attempts. |
| `POST /api/files?name=`, `GET /files/{key}` | Upload and read files by their SHA-256 key. Without a `Content-Type` the name's extension gives it. |
| `GET /files/{key}?token=`, `PUT /api/upload?token=` | The addresses the MCP tools `read_file` and `upload_file` return. They need no access token, open one file or take one attachment, and end after 10 minutes. |

### Limits

A member's client, such as all their Amp threads together or the app, gets 600 requests a minute at each
Cloudflare location, MCP messages and API requests counted alike. Signing in, registering a client and
token requests get 60 a minute from one address together. Past that the answer is 429 with
`Retry-After` and the code `too_many_requests`; an MCP tool answers with the same code as its error, so the
client keeps its connection. The app keeps the team data it has on screen meanwhile.

The snapshot's `ETag` stands for a count of changes and the live work sessions, so a 304 costs the
database a few rows. A page that is open asks for it every 15 seconds.

## MCP answers

Both servers leave out a field that is null, an empty list or an empty object. In `before` of `edit_record`
such a field is `null`. A repository without a role has the role `""`. In Oner Cloud one with a project in Amp names it as `amp`.

| Tool | Answer |
| --- | --- |
| `find_work` | `{ project?, open, done }` for `{ about, repository?, project? }`: up to 6 open records and 3 finished in the last 30 days, archived ones too, that share the most telling words with `about`, each `{ id, title, kind, status, project?, working?, about }`. An agent calls it before it starts work a person asked for in a chat. A repository no project has searches every project the member sees, and leaves `project` out. `project` is `{ id, name, rules?, group?, moreRules? }`, also when no record matches: `rules` and `group` as `read_project` gives them, up to 8,000 characters. The mandatory rules come first, each whole or not at all, and `moreRules` says in a sentence how many were left out and that `read_project` has them. |
| `edit_rule` | `{ id, name }` for `{ id, rule, name?, before?, operation? }`: adds, changes or, with `rule: null`, removes one rule of project `id`, and the others stay. `rule` and `before` are whole rules, `{ text, when?, roles?, mandatory?, decision? }`. A new rule needs only `rule`; without `name` it gets one from `operation`. A retry with the same `operation` applies once: when the rule was changed or removed since, it is refused and changes nothing. So is removing a rule the project does not have. `before` is the rule as read, and one that no longer matches is refused with the current rule (code `conflict` and `details.current` in Oner Cloud). Whoever sees the project may change its rules. Those of its group change with `edit_group`, for the owner of the workspace alone, and on this computer in the app. |
| `search_records` | A page of `{ id, title, kind, status, project?, assignee?, priority?, parentId?, groupTitle?, place?, visibleTo?, working?, question?, updatedAt }`, 50 unless `limit` says otherwise, and `next` for `offset` when more follow. `working` is the executor and `question` the text alone. `project` is left out when one was asked for. |
| `read_record`, and `brief.record` of `start_work` | The record with its newest comments, up to 20,000 characters. `earlierComments` says how many older ones `all: "true"` adds. |
| `create_record`, `edit_record` | `{ id, uuid, link?, title, status, updatedAt }`. |
| `comment_record`, `create_project`, `edit_project` | `{ id }`. |
| `read_project`, and `brief.project` of `start_work` | The project with `uses`, the ids of projects it uses, and `usesFor`, what for by those ids. `edit_project` replaces `uses` and changes the notes `usesFor` names, an empty one removing its note. In Oner Cloud links to projects the member cannot see are left out and stay. |
| `list_groups`, `create_group`, `edit_group`, `arrange_projects`, only in Oner Cloud | The groups, and changes to them and to the order of the list. |
| `read_map`, only in Oner Cloud | `{ project, part?, guide? }` answers `{ commits, parts }` with the top parts and `inside` names by id, or the named part with its `path`, everything below it, `usedBy` and open `tasks` (`id`, `title`, `status`). An empty map or `guide: "true"` adds the guide. |
| `edit_map`, only in Oner Cloud | `project`, and `parts`, `checked`, `commits` and `changes` of `PATCH /api/projects/{id}/map`; answers `{ parts: count, loose? }`, with open tasks left without a part. |
| `propose_changes`, only in Oner Cloud | `{ operation, project, executor, decider?, items }`, up to 100 `{ record, changes, reason, news?, sure? }`. `decider` names a member who sees the project and every record a change names, the caller by default. `changes` takes `title`, `status`, `kind`, `bucket`, `priority`, `plan`, `parentId` as in `edit_record`. A new proposal replaces the open one on that record. `sure: true`, on up to 25 items, applies the change at once when it only sets the status of an open task: `Done` with a link to a pull or merge request in `reason`, or `Duplicate` with the id of another task of the project that everyone there sees. A task with an open question or a live work session, a change with `news` and one an agent applied before wait for the person all the same. Answers `{ proposed, applied?, skipped: [{ record, why }] }`, with the applied records by the names given, skipping changes already in place or rejected before without anything new in `news`. Retrying the operation returns the same answer. |
| `edit_sections` | `{ id, sections }`. |
| `order_documents` | `{ id, places }`. |

In Oner Cloud `find_project`, `read_project` and `brief.project` add `map`, top names by id, when
there is a map. `start_work` also gives `parts` with each placed part's `id`, `path`, `what`, `course`,
`keep`, `uses` and `code`, including the course and rules above it. On a mapped task, `end_work` with
`done` answers 409 `map` once if none of this member's agents checked a part since starting; the
session stays open and the next call goes through.

## Compatibility

Oner Cloud serves the interface of a tagged oner release (`apps/web/oner-ui.mjs` pins the tag
and each file's SHA-256). A change to the app API therefore ships in this order: the cloud
learns the new shape first, then oner releases an interface that uses it, then the cloud pins
that release. A field the interface does not know is ignored, and the local server never needs
the cloud, so a newer cloud never breaks an older app.
