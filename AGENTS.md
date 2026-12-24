# Working on Oner

Oner is a tracker app: one interface (`ui/`) served by a local Node server (`panel/`), the
Electron desktop app (`desktop/`), the `oner` CLI (`bin/`) and a local MCP server
(`panel/mcp.mjs`). Oner Cloud, a separate closed repository, serves the same interface for team
projects; [docs/api.md](docs/api.md) is the contract between them.

- Personal data lives in `~/.oner/workspace` (`ONER_WORKSPACE` overrides it). A test sets
  `HOME` or `ONER_WORKSPACE` to a temporary directory and never touches the real one.
- Develop on Node.js 26 (`.nvmrc`). Dependencies install with pnpm into one workspace, the root and `ui/components` together: `pnpm install` (3 s in an orb from a filled store, under 0.1 s when nothing changed).
- After editing `ui/components`, run `pnpm --dir ui/components build` (under 1 s: `bun check`, then the bundle) and commit changes to `ui/app.js`, `ui/app.css`, `ui/markdown.js` and `ui/components/NOTICES.txt`.
- A change to a request or answer in `docs/api.md` updates that file in the same change and
  keeps older clients working: Oner Cloud learns a new shape before the interface uses it.
- Local mode never needs the network. Code that reaches Oner Cloud goes through
  `panel/cloud.mjs` and does nothing while signed out.
- For one test file, run `node --test tests/panel-workspace.test.mjs` (0.2 s). For a browser case in an Amp orb, run `PLAYWRIGHT_CORE="$HOME/.cache/oner-playwright/node_modules/playwright-core" node --test --test-name-pattern='subtasks fold' tests/projects-appearance.test.mjs` (1 s).
- For the full suite, run `node --test tests/` with the same `PLAYWRIGHT_CORE` path in an orb (about 20 s on a busy machine). CI splits it by file over three runners, so a long test file is best split too; files run side by side and need ports of their own. Without it, browser tests skip. The desktop test (`tests/desktop.test.mjs`, 3 s) needs the dependencies installed.
- `pnpm exec electron-builder --linux --publish never` packages the desktop app into `dist/` (1.5 min in an orb, plus about 2 min the first time to download its AppImage tools).

## Releases

A release is a `chore(release): X.Y.Z` pull request that changes `version` in `package.json`, then a `vX.Y.Z` tag on its merge commit. It ships everything merged since the last tag. Choose the version from what those changes give the person using Oner, read in `git log <last tag>..origin/main`, not from the `feat` or `fix` in their subjects:

- Patch: fixes, and changes to what already exists, such as a new control on an existing page, a reworked layout, or speed. Subtasks folding into their main task (#241) and Working showing only during a live session (#228) are patches.
- Minor: something the user could not do before, such as a new page, a new kind of record, or a new CLI command or MCP tool, or a change other clients notice: a new shape in `docs/api.md` or in the files under `~/.oner/workspace`. Desktop tabs and updates (#230) and personal projects in Oner Cloud (#222) are minors.
- 1.0 and any later major only when the user names it.

When you propose a release, name the version and the change that sets it.
