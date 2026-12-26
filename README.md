# Oner

Oner is a project and task tracker for people who work with AI coding agents. You keep projects,
tasks, bugs, ideas and documents in one place, and your agents read and update the same records:
they pick up a task, note what they decided, and report the result. It is fast, works from the
keyboard, and runs on your own computer without an account.

## What it does

- **Projects and records.** Tasks, bugs, ideas, documents and references, sorted into Work, To
  sort and Library, with statuses, assignees, plans, comments, images and video.
- **Your own list of projects.** Drag projects into your order, and keep the rest in groups. A team
  starts from the order its owner sets, and each person changes it for themselves. A group opens the work
  of all its projects at once, and its description and rules for agents hold for each of them.
- **How projects depend on each other.** A project says which others it uses and what for, and each of
  those shows who relies on it. What most projects of a group use is one step away as its shared tools.
- **Today.** What waits on you, what is in progress, and what you put next, for one project or all
  of them. Agents ask with ready answers, and your answer reaches the agent through the task.
- **Backlog and notes.** Group, filter and sort the backlog, sort new records one at a time, and
  keep a private list of notes that can turn into tasks.
- **An input that files for you.** Connect Claude Code or Codex from the input at the bottom, and
  type what needs doing. It finds the project, spots a repeat, words the task and asks when it is
  not sure. It is off until you choose it.
- **Search.** Press ⌘ K or Ctrl K to find any project, person or record, and open it with the
  arrow keys and Enter.
- **Agents.** Coding agents connect over MCP and work with the same projects you see in the app.
- **Desktop, browser and command line.** The same interface runs as a desktop app or in a
  browser, and the `oner` command does the same work from a shell.

## Local mode and Oner Cloud

**Local mode** is free and needs no sign-in. You create as many projects as you like and keep a
list of the people you assign work to. Everything is stored in `~/.oner/workspace` on your
computer and works offline. Nothing is sent anywhere unless you connect an agent to the input.

**Oner Cloud** is the hosted service for teams: shared projects, access rights, sign-in and an
MCP server for agents at mcp.oner.so. When you sign in, your team's projects appear next to your
local ones. Team data lives in the cloud; local projects stay on your computer. The web
version at app.oner.so runs the interface from this repository. The cloud backend is a separate,
closed project, and [docs/api.md](docs/api.md) describes the API between the two.

## Install

**Desktop app.** Download Oner for macOS or Linux from the
[latest release](https://github.com/nk-o/oner/releases/latest). The macOS app has no Apple
Developer ID, so the first time macOS refuses to open it: open System Settings → Privacy &
Security and choose Open Anyway. After that the app checks GitHub for new versions and updates
itself when it runs from a folder it can write to, such as Applications, or as the Linux
AppImage; the tar.gz and an app opened from the disk image offer the download. It installs only
updates signed with the project's update key for that version. `oner://open/local/task/<id>`
links open a personal record in a new tab; on Linux the system sends them to Oner once the AppImage is
integrated into the desktop, for example with Gear Lever or AppImageLauncher 3 (version 2 cannot
start it).

**From source.** With Node 20 or newer and git:

```sh
git clone https://github.com/nk-o/oner
cd oner
ln -s "$PWD/bin/oner.mjs" ~/.local/bin/oner   # puts the oner command on your PATH
oner                                          # opens Oner in your browser
```

`oner` also prints a link that lets one more browser in. Other accounts on the same computer cannot
open your Oner: a browser without that link sees only how to get one.

With Node 26, `pnpm install && pnpm desktop` runs the desktop app from the checkout.

## Connect your agents

For local projects, add an MCP server that runs `oner mcp`. For example, in Claude Code:

```sh
claude mcp add oner -- oner mcp
```

The desktop app, the browser and `oner mcp` all read the same `~/.oner/workspace`, so a task an
agent creates shows up in the app right away. For team projects, connect agents to the Oner Cloud
MCP server at `https://mcp.oner.so/mcp`. Both servers have the same tools, so an agent works the
same way in either mode.

Agents see the pictures in a record too: `read_file` opens an image, a screenshot or a video from
its text or its attachments, and an agent adds its own with `attach_file`, or with `upload_file` in
Oner Cloud when the file is on disk.

## Let your agent file tasks

The app can hand what you type to Claude Code or Codex installed on this computer, with the sign-in
it already has. The agent gets your words and the names of your projects and open tasks, so these
reach its provider, also for local projects. It runs without tools and cannot read your files or
change anything: it answers with a plan, and Oner saves it as your change. When a plan for a project
other people read has words from records they cannot see, or much more than you typed, Oner shows
the whole text and asks first. The web version at app.oner.so has no computer to run an agent on and
adds the task as you typed it.

## Commands

| Command | What it does |
| --- | --- |
| `oner` | Starts Oner and opens it in the browser. |
| `oner login`, `oner logout` | Signs this computer in to Oner Cloud, or out. |
| `oner projects list` | Lists projects. `oner projects --help` shows the rest; see [the CLI guide](docs/projects-cli.md). |
| `oner mcp` | Runs the MCP server for local projects over stdio. |

## Development

Use Node 26 (`nvm use` reads `.nvmrc`).

- `ui/components` holds the interface (React, Tiptap, Base UI). Run `pnpm install`, then
  `pnpm --dir ui/components build` after editing it, and commit the built `ui/app.js`,
  `ui/app.css` and `ui/markdown.js`.
- `panel/` is the local server and storage. `panel/server.mjs` serves the API from
  [docs/api.md](docs/api.md), and `panel/cloud.mjs` is the Oner Cloud client.
- `desktop/main.mjs` is the Electron app: windows with tabs (`desktop/window.mjs`), menus,
  settings and updates (`desktop/updates.mjs`). `pnpm dist` packages it into `dist/`.
- `node --test tests/` runs the tests. Browser tests need `PLAYWRIGHT_CORE` pointing at an
  installed `playwright-core`.
- A `v*` tag publishes a release: the interface for Oner Cloud and the desktop packages. The
  release signs each update with the `UPDATE_SIGNING_KEY` secret, an ed25519 key whose public
  half is `publicKey` in `desktop/updates.mjs`, and fails without it. The macOS app is also
  signed and notarized when the repository has the `MAC_CERTIFICATE`,
  `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`
  secrets.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
