# Setting up oner

This file is for the coding agent that sets oner up. The user asked you to install or set up
oner. Do everything that needs no decision yourself, ask the user only what follows, and
finish with a working install and a link to the settings page.

## 1. Get the checkout

If this file is not already inside a clone, clone the repository in `~/work/oner` or the
location the user names. Keep an existing checkout, including one at `~/.oner`.

```bash
mkdir -p ~/work
git clone https://github.com/nk-o/oner.git ~/work/oner
```

Never clone into `~/.agents`. Codex, Cursor, and several other agents read `~/.agents/skills` on
their own, and would load the raw sources next to the built copies. The build refuses to run
from there.

Oner keeps settings in `~/.oner/config.json` and active runs, archives, the team clone and
pending changes in `~/.oner/workspace`. For an older source checkout at `~/.oner`, Oner adds a
local Git exclusion for the workspace so it stays private across branch switches. Keep the
data directory when replacing one of those checkouts.

On upgrade, the first settings read imports the checkout's existing config if the central
file is missing. The first workspace command moves the previous default workspace in
`~/.local/share/oner/workspace` and leaves a link there for older clients. An existing symlink
to another disk keeps using that storage. If two workspace
directories already exist, Oner stops and keeps both. Run the upgrade while agents are idle.
`ONER_CONFIG` selects another settings file. `ONER_WORKSPACE` selects another workspace
directory, followed by `$XDG_DATA_HOME/oner/workspace` when XDG_DATA_HOME is set. Linked source
worktrees use their own `config.json` unless `ONER_CONFIG` is set.

When upgrading a workspace that already contains saved work, follow the
[Projects migration guide](docs/projects-migration.md) before reopening the panel.

### Move older working files

Pause sessions that can write Oner state before upgrading. From the updated Oner checkout,
run the migration against the directories that hold your repositories, worktrees, and grouping
folders. With no arguments it inspects the current repository and its registered worktrees.

```sh
node skills/oneshot/migrate.mjs --tree "$HOME/work" "$HOME/.t3/worktrees"
node bin/build.mjs
```

The migration copies the live files into `~/.oner/workspace/projects` and verifies independent
recovery copies under `~/.oner/workspace/migration`. Large files, hidden files, and symlinks are
retained there. Git-tracked files and unignored checkout folders stay in place. If two copies of
an active log, series, board, or inbox differ, compare the paths the command prints, put the
chosen contents at the live path, and run `node skills/oneshot/migrate.mjs --resolve <live-path>`.
The old paths on run, inbox, and series commands resolve to the migrated files.

Before resuming sessions, use the confirmation token from that migration to move the verified
legacy directories out of projects. Use the same token again if this step was interrupted.
If a source changed after it was copied, run the migration again and use its new token.

```sh
node skills/oneshot/migrate.mjs --confirm <token>
```

Open new sessions in Claude and Codex so both load the updated instructions. Recovery copies
stay local even after confirmation. A legacy directory on a separate filesystem stays in place
with its verified recovery location printed, so it can be handled without a partial move.

### Codex sessions with restricted writes

Oner's commands and hooks need to write to the directory printed by
`node skills/oneshot/workspace.mjs where`. In Codex CLI, add it to the session's
writable directories with `codex --add-dir "$(node skills/oneshot/workspace.mjs where)"`.
Run the path command from the Oner checkout, then start Codex in your project with
that absolute path. Sessions that create scratch files or coordinate series also use
`~/.oner/tmp` or `~/.oner/series-workers`. Grant only the directories the session needs.
[Codex CLI permission flags](https://learn.chatgpt.com/docs/developer-commands?surface=cli#global-flags)

If your host manages the sandbox, authorize Oner's state directories through that host
or approve individual commands it restricts. Keep the existing sandbox for the rest
of your files. In Codex, review the updated hooks with `/hooks` after rebuilding.

A team can share its projects and their rules through a private Git repository, empty at first.
Connect with `node skills/oneshot/workspace.mjs connect <url>`. An exact repository match in one
workspace applies its project rules automatically. Ask your agent to [select repositories or
register a project](skills/oneshot/references/team.md#connecting). Personal choices stay local.
Organization grants no longer enable sharing. Select exact repositories for Team access.
Existing connections remain available, but edits queued by
older clients lack a source checkout and stay on disk. Sync approved edits before upgrading
or review and re-enter them afterwards. Team members can read the entire workspace history.
Use separate private repositories for teams with different access.

## 2. Check the machine, without asking

Run these from the checkout and read what they print:

```bash
node --version
command -v git jq lsof gh
node bin/status.mjs
```

Node 20 or newer and git are required. When either is missing or Node is older, stop and tell the
user how to install it for their system, then continue once they have. The others are needed by
some skills: `jq` by the oneshot hooks, `lsof` by the worktree and cleanup scripts to see which
ports are in use, and `gh` by everything that reads or opens pull requests. Name the missing ones
and how to install them, and go on. `bin/status.mjs` lists every agent oner
can install into, whether its CLI and its directory exist, the external reviewers and whether
their CLIs exist, and the skills.

oner runs on macOS and Linux. On Windows it runs inside WSL.

## 3. Ask the user, in one message

Put the questions below in one message, numbered, each with your recommended answer taken from
what `bin/status.mjs` found. Ask nothing else, and use the recommendation for anything the user
skips.

Route questions using the [session reference](targets/references/index.md) for the actual host.
Without a suitable question tool, send the numbered list in chat, end the turn, and wait for
the user's answers.

1. **Language.** Which language should the agents reply in? Code, commit messages, and pull
   requests stay in English whatever they choose. Recommend the language the user is writing to
   you in.
2. **Agents.** Which of the agents found on this machine should get the rules and skills?
   Recommend all of them. List only the ones whose CLI or directory exists.
3. **External review.** Which installed providers should review changes through the user's
   subscriptions? Explain that enabling one sends sanitized code from any repository to that
   service on every review. Recommend the installed providers. Enable only the ones the user
   approves.
4. **Skills to leave out.** Recommend none. Mention that any skill can be turned off later.

## 4. Write the config and build

Use the config path printed by `node bin/status.mjs`, normally `~/.oner/config.json`. Create
its parent directory with owner-only permissions when missing. Preserve existing settings
and edit only the keys the user chose. The optional `$schema` path points to
`config.schema.json` in the source checkout. For a fresh install at `~/work/oner`:

```json
{
  "$schema": "../work/oner/config.schema.json",
  "language": "German",
  "targets": { "cursor": { "enabled": false } },
  "externalReview": { "codex": { "enabled": false } }
}
```

If the user has a separate repository for personal files, set `local.repository` to its Git
URL in the same config. Its root becomes `local/`, so it holds `AGENTS.md`, `skills/` and any
other personal files directly. Git must already have access to a private repository. Omit this
setting to keep personal files on disk only. Clearing it later leaves `local/` intact.

Then build:

```bash
node bin/build.mjs
```

It prints one line per agent. When it refuses, it names the file in the way and why:

- A file it would overwrite and did not write itself, such as the user's own `~/.claude/CLAUDE.md`:
  show the user the file, and with their agreement move its content into `local/AGENTS.md`,
  which the build appends to the rules. Personal skills go in `local/skills/<name>/`.
- A symlink into something that is not a checkout of this repository: show it and ask.
- Existing `local/` files that differ from the personal repository: the build keeps every
  file and refuses the connection. Reconcile the named files before retrying.

A symlink into an older checkout of this repository is replaced on its own, with the settings it
pointed at kept. When that older checkout sits at `~/.agents`, tell the user to remove it once
they have checked the new install, since Codex reads `~/.agents/skills` and would list every
skill twice.

## 5. Finish

- When the build printed a line asking to trust Codex hooks, tell the user to run `/hooks` in
  Codex once. Codex skips a new or changed hook until then.
- Start the settings page in the background with `node bin/ui.mjs` and give the user the `Settings:`
  address it prints. Say that it runs until that process stops, and that asking an agent to "open
  oner settings" starts it again.
- Tell the user to start a new session in each agent, because the rules load at startup.

Report in a few lines: which agents got oner and where, the language, the reviewers, the
settings page address, and anything left for the user to do.

After this, the `configure` skill handles changes, updates, and the settings page.
