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

**Oneshot every task, from a quick fix to a big feature or a whole product.**

[![License: MIT](https://img.shields.io/badge/license-MIT-127a68?style=flat-square)](LICENSE) [![Runs on macOS, Linux, and WSL](https://img.shields.io/badge/os-macOS%20%7C%20Linux%20%7C%20WSL-3563c9?style=flat-square)](#install) [![Needs Node 20 or newer](https://img.shields.io/badge/node-20%2B-8f5d07?style=flat-square)](#install)

<p>
<picture><source
  media="(max-width: 1100px)" srcset="docs/assets/empty.svg"><source
  media="(prefers-color-scheme: dark)" srcset="docs/assets/agents-dark.svg"><img
  src="docs/assets/agents-light.svg" alt="Claude Code, Codex, Cursor, Gemini CLI, Copilot CLI, OpenCode, Grok Build"></picture><picture><source
  media="(min-width: 1100.02px)" srcset="docs/assets/empty.svg"><source
  media="(prefers-color-scheme: dark)" srcset="docs/assets/agents-phone-dark.svg"><img
  src="docs/assets/agents-phone-light.svg" alt=""></picture>
</p>

</div>

## How it works

oner is an autopilot for your coding agents. Write tasks the way you would tell a colleague:
"the checkout button does nothing on mobile", "add CSV export to the reports page". The agents
plan the work, build it, test it in the running app, get it reviewed, and ship it, while you do
something else.

<p align="center">
<picture><source
  media="(max-width: 1100px)" srcset="docs/assets/empty.svg"><source
  media="(prefers-color-scheme: dark)" srcset="docs/assets/map-dark.svg"><img
  src="docs/assets/map-light.svg" alt="Route map of four tasks. You write tasks in plain words, and the main agent gives every task its own agent. The tasks are: The checkout button does nothing on mobile, Add CSV export to the reports page, Make the dashboard load faster, Rewrite the signup page copy. They move side by side, each with an agent at work on it, through the same stops. Plan splits the work into steps. Build has an agent for each step. Check runs the tests, then the running app. Second opinion comes from models from other vendors, and the agent fixes what they find. Every task ends at a pull request, ready for you to merge. One setting lets it merge, deploy, and check production on its own."></picture><picture><source
  media="(min-width: 1100.02px)" srcset="docs/assets/empty.svg"><source
  media="(prefers-color-scheme: dark)" srcset="docs/assets/map-phone-dark.svg"><img
  src="docs/assets/map-phone-light.svg" alt=""></picture>
</p>

The main agent gives every task its own agent, so many tasks move at once and your chat stays
free. That agent plans the work and hands the steps of the plan to agents of its own. When the
code is ready, it runs the tests, opens the app and checks the result there, and asks
models from other vendors for a second opinion. It fixes what they find, then merges, deploys,
and checks that production works.

Out of the box it stops one step earlier, at a pull request ready to merge. One setting lets it
ship on its own.

## When it asks you

Rarely. It stops only for things that are hard to undo or are not its call: deleting data,
anything with payments, who gets access, a new paid service. Until you answer, nothing merges.
Everything else it decides on its own and lists in the report, so you can overturn a choice
later.

Tell it you are away, and it keeps going with the permissions you already gave.

## Install

Ask your coding agent:

> Set up oner: clone https://github.com/nk-o/oner and follow its INSTALL.md.

It asks you four short questions and sets up every agent on your machine with the same rules and
skills: Claude Code, Codex, Cursor, Gemini CLI, Antigravity, GitHub Copilot CLI, OpenCode, Grok
Build, and Amp. They stay in sync from then on.

Runs on macOS and Linux, and on Windows inside WSL. Needs Node 20 or newer, git, and the GitHub
CLI `gh`.

## Day to day

- **Projects.** Run `oner` to open your work. Use Cmd or Ctrl + K to find a project, task,
  document or teammate. Copy prompt gives you a message to paste into an agent session.
  Home shows current work. Open a project's Completed tab for closed tasks, or search for
  an exact ID. Library keeps documents, ideas and references readable after work ends.
  The composer shows where a new record will go. Drafts stay on this device. Submitted
  team edits sync with the selected workspace. The top bar says when one did not save and
  lets you fix, retry or discard it.
- **Settings and tools.** Use the sliders in the top bar to change agent preferences,
  manage workspace access, edit personal skills or show agent activity.
- **Updates.** The agent offers a new version once a day. Nothing changes until you agree.
- **Your own rules and skills.** Put them in `local/`. They are added to the shared ones and
  stay out of git.

## Good to know

This is the set our team uses every day, published as it is. It changes whenever an agent
handles a real task worse than it should, so an update can change how things work. Take what
helps.

## Learn more

- [How it works inside](docs/how-it-works.md): the build, where files go for each agent, and
  what outside reviewers receive.
- [All skills](docs/skills.md), and how to run the steps by hand.
- [Releases](docs/oneshot.md): when a task stops at a pull request and when it deploys.
- [Credits](docs/credits.md): where each skill came from.

oner started from the skills by [Lauren Tan](https://github.com/cursor/plugins/tree/main/pstack)
and [Matt Pocock](https://github.com/mattpocock/skills), and many of ours are still based on
theirs.

## License

MIT, see [LICENSE](LICENSE). Parts adapted from other projects keep their own licenses, listed
with their copyright in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
