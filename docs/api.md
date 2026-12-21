# Oner API

Oner has two HTTP surfaces. The **app API** is what the interface in `ui/` calls. The local
server (`panel/server.mjs`) answers it on this computer, and Oner Cloud answers the same calls at
app.oner.so for team projects. The **cloud API** is what the app's cloud client
(`panel/cloud.mjs`) and the CLI call on Oner Cloud as the signed-in member. Agents use MCP
instead: `oner mcp` for local projects, mcp.oner.so for team projects, with the same tool names.

All bodies are JSON unless a section says otherwise. Ids that a client creates are lowercase
UUIDs, and a write that carries an `operation` UUID applies once however often it is retried.

## App API

The page reads its token from `<meta name="token">` and its profile from
`<meta name="draft-profile">`. Every write sends `X-Token`; `/api/projects` also sends
`X-Profile`. The local server binds to 127.0.0.1 and refuses any other `Host`.

| Request | Answer |
| --- | --- |
| `GET /api/projects` | The snapshot below. `?item=<uuid>&scope=<scope>` also loads one team record in full. |
| `GET /api/projects?images=1` | `{ imageRevision }`, which changes when a local logo or avatar does. |
| `POST /api/projects` | One change, below. `{ uuid }` or `{ id }` on success, else `{ status, reason, error, conflicts? }`. |
| `POST /api/project-media?uuid=&project=` | A file body (image or video up to 50 MiB). `?team=<version>` sends it to Oner Cloud. Answers `{ href }`. |
| `GET /project-media/personal/<sha256>.<ext>`, `GET /cloud-files/<key>` | A local or team file, with range requests. |
| `GET /api/cloud`, `POST /api/cloud {action: login|logout}` | `{ status: signed_in|signed_out|expired, address, member, signing? }`. |
| `GET /api/workspace` | `{ path, cloud, team: { projects } | null }`. `path` is empty in Oner Cloud. |
| `GET /api/workspace?project=<team id>` | `{ purpose, repos, rules, tasks }` of a team project. |
| `GET /api/panel` | `{ app: "oner-panel", panelId, pid, revision, outdated }`, so an open page notices a restart. |

The snapshot (`Snapshot` in `ui/components/model.ts`):

```ts
{
  cloud: 'signed_in' | 'signed_out' | 'expired'; cloudUnavailable?: string; warning?: string;
  me: string; people: string[]; avatar: { revision, src? } | null; imageRevision: string;
  projects: { id, name, description?, scope?, shared?, logo?, links?, related?, members? }[];
  items: { uuid, id, project, title, description, kind, bucket, status, assignee?, creator?,
           executor?, priority?, plan?, comments[], attachments?, createdAt?, updatedAt?, scope?, shared? }[];
  workspaces: Record<scope, { name, version, people, readOnly?, writer?, members?, memberId? }>;
  projectAliases: Record<string, string>;
}
```

A comment reads `{ id, author, client?, executor?, body, agentActivity?, createdAt }`. `client`
names the agent that wrote it under the author's name, such as `Amp`, and is empty for a person.
`executor` names the agent and model as `Agent · Model`, such as `Amp · Claude Opus 5.5`, when
the agent gave it or its live work sessions on the record name one model; older agent comments
may lack it. A comment
with `agentActivity` is an agent's note for the next agent: the app hides it unless the page
has `agents=1`, and MCP's `read_record` returns it. An agent writes one with `comment_record`
and `agentActivity: true`.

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
| `comment` | `uuid`, `id`, `text`; `oner mcp` adds `client`, `executor` and `agentActivity` | both |
| `logo`, `avatar` | `project`, `image` (base64 PNG) or `null`, `previous`, `operation` | both; `avatar` local only |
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
`https://mcp.oner.so/.well-known/oauth-authorization-server`. A refusal answers
`{ error: { code, message, details? } }`, and an `edit` whose `before` no longer matches answers
409 with `details.current`.

| Request | Purpose |
| --- | --- |
| `GET /api/me`, `GET /api/members` | The signed-in member and the workspace's people. |
| `GET /api/projects`, `GET /api/projects/{id}` | The projects the member may see, and one with repositories and rules. A hidden project answers 404. |
| `GET /api/projects?item=&scope=&activity=` with `X-Profile` | The team part of the app's snapshot in one request: `{ projects, items, workspaces }` as above, the open `item` read whole and `activity`'s open tasks. The app's server reads team data this way. |
| `POST /api/projects`, `PATCH /api/projects/{id}` | `{ operation, name, purpose?, members? }` creates, and `{ name?, purpose?, members? }` changes. `members` holds member ids, the writer always among them, or `null` for the whole workspace. |
| `POST /api/projects/{id}/logo?name=logo.png` | A PNG body replaces the logo. |
| `GET /api/records?project=&query=&all=true` | Record summaries, each with `priority` as `{ value, name }` or `null` and `link`, the record's page in the app. Every record answer carries `link`. Each word of `query` matches the id, title or description, in any order; records with every word in the title come first. |
| `GET /api/records/{uuid}` | One record with comments and files. |
| `POST /api/records` | `{ operation, project, title, description?, kind?, assignee?, executor?, parentId? }`; `operation` becomes the uuid. `assignee` is a member's name. `parentId` is the id of the main task, a record of the same project. |
| `PATCH /api/records/{uuid}` | `{ operation, before, changes }`. `priority` in `before` and `changes` is a level name (`Urgent`, `High`, `Medium`, `Low`) or `null`. `parentId` is the id of a main task in the same project, never the record or one below it, or `null`. |
| `POST /api/records/{uuid}/comments` | `{ operation, text, agentActivity?, executor? }`. `executor` counts only from an agent; it defaults to the agent's live work session on the record. |
| `POST /api/records/{uuid}/attachments` | `{ operation, name, key }` for an uploaded file or `{ operation, name, url }` for a link. |
| `GET /api/tasks?project=` | Technical tasks of a project and their attempts. |
| `POST /api/files?name=`, `GET /files/{key}` | Upload and read files by their SHA-256 key. |

## Compatibility

Oner Cloud serves the interface of a tagged oner release (`apps/web/oner-ui.mjs` pins the tag
and each file's SHA-256). A change to the app API therefore ships in this order: the cloud
learns the new shape first, then oner releases an interface that uses it, then the cloud pins
that release. A field the interface does not know is ignored, and the local server never needs
the cloud, so a newer cloud never breaks an older app.
