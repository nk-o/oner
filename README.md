<!--
Every picture comes twice, for a wide and a narrow column, and empty.svg hides the one that does
not fit. One <picture> cannot do both: when a visitor picks a GitHub theme by hand, GitHub drops
the width condition from its dark source, and Safari ignores the theme inside an SVG. The tags
touch because a space between them would put the hidden picture on a line of its own.
-->
<h1 align="center">
<picture><source
  media="(max-width: 1100px)" srcset="docs/assets/empty.svg"><source
  media="(prefers-color-scheme: dark)" srcset="docs/assets/header-dark.svg"><img
  src="docs/assets/header-light.svg" alt="oner"></picture><picture><source
  media="(min-width: 1100.02px)" srcset="docs/assets/empty.svg"><source
  media="(prefers-color-scheme: dark)" srcset="docs/assets/header-phone-dark.svg"><img
  src="docs/assets/header-phone-light.svg" alt=""></picture>
</h1>

<div align="center">

**Projects and tasks for you and your agents, on your computer or shared with your team.**

[![License: MIT](https://img.shields.io/badge/license-MIT-127a68?style=flat-square)](LICENSE) [![macOS and Linux](https://img.shields.io/badge/os-macOS%20%7C%20Linux-3563c9?style=flat-square)](#install) [![Needs Node 20 or newer](https://img.shields.io/badge/node-20%2B-8f5d07?style=flat-square)](#install)

</div>

Oner is a tracker for people who work with coding agents. You keep projects, tasks, ideas and
documents in one place, and your agents read and update the same records: they take a task,
write down what they decided, and bring back the result. It is fast, works from the keyboard,
and runs on your computer without an account.

## What you get

- **Projects and records.** Tasks, bugs, ideas, documents and references, sorted into Work, To
  sort and Library, with statuses, assignees, plans, comments, images and video.
- **Search everything.** Press ⌘ K or Ctrl K to find a project, a person or a record, and open it
  with the arrow keys and Enter.
- **Local mode.** Create as many projects as you like and keep a list of the people you assign
  work to. Everything stays in `~/.oner/workspace`, works offline, and needs no sign-in.
- **Agents included.** `oner mcp` gives agents on your computer the same MCP tools Oner Cloud
  gives agents everywhere, and `oner projects` does the same from a shell.
- **Oner Cloud, when you share.** Sign in to see your team's projects next to your own. Team
  data lives in Oner Cloud; personal projects never leave your computer.

## Install

**Desktop app.** Download Oner for macOS or Linux from the
[latest release](https://github.com/nk-o/oner/releases/latest). The macOS build is not signed
yet, so the first time, right-click Oner and choose Open.

**From source.** With Node 20 or newer and git:

```sh
git clone https://github.com/nk-o/oner
cd oner
ln -s "$PWD/bin/oner.mjs" ~/.local/bin/oner   # puts the oner command on your PATH
oner                                          # opens Oner in your browser
```

`npm install && npm run desktop` runs the desktop app from the checkout.

## Commands

| Command | What it does |
| --- | --- |
| `oner` | Starts Oner and opens it in the browser. |
| `oner login`, `oner logout` | Signs this computer in to Oner Cloud, or out. |
| `oner projects list` | Lists projects. `oner projects --help` shows the rest; see [the CLI guide](docs/projects-cli.md). |
| `oner mcp` | Runs the MCP server for local projects over stdio. |

To give an agent your local projects, add an MCP server that runs `oner mcp`. For Claude Code:

```sh
claude mcp add oner -- oner mcp
```

The desktop app, the browser and `oner mcp` all read the same `~/.oner/workspace`, so a task an
agent creates shows up in the app right away.

## Oner Cloud

Oner Cloud is the hosted service for teams: shared projects, access, sign-in and an MCP server
at mcp.oner.so. Its web app at app.oner.so serves the same interface as this repository, from a
tagged release. Its backend is closed source; [docs/api.md](docs/api.md) describes the API this
app uses to talk to it and the one the interface calls.

## Development

- `ui/components` holds the interface (React, Tiptap, Base UI). Run `npm ci && npm run build`
  there after editing it and commit the built `ui/app.js`, `ui/app.css` and `ui/markdown.js`.
- `panel/` is the local server and storage. `panel/server.mjs` serves the API from
  [docs/api.md](docs/api.md), and `panel/cloud.mjs` is the Oner Cloud client.
- `desktop/main.mjs` is the Electron app. `npx electron-builder` packages it into `dist/`.
- `node --test tests/` runs the tests. Browser tests need `PLAYWRIGHT_CORE` pointing at an
  installed `playwright-core`.
- A `v*` tag publishes a release: the interface for Oner Cloud and the desktop packages.

## Agent skills

This repository also still holds the agent skill set Oner started as (`skills/`, `INSTALL.md`).
It is moving to its own repository; until then, [INSTALL.md](INSTALL.md) sets it up as before.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
