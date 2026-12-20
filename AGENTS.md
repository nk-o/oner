# Working on Oner

Oner is a tracker app: one interface (`ui/`) served by a local Node server (`panel/`), the
Electron desktop app (`desktop/`), the `oner` CLI (`bin/`) and a local MCP server
(`panel/mcp.mjs`). Oner Cloud, a separate closed repository, serves the same interface for team
projects; [docs/api.md](docs/api.md) is the contract between them.

- Personal data lives in `~/.oner/workspace` (`ONER_WORKSPACE` overrides it). A test sets
  `HOME` or `ONER_WORKSPACE` to a temporary directory and never touches the real one.
- After editing `ui/components`, run `npm --prefix ui/components run build` and commit changes to `ui/app.js`, `ui/app.css`, `ui/markdown.js` and `ui/components/NOTICES.txt`. Run `npm --prefix ui/components ci` first only if dependencies are missing or changed. Reinstalling clears the TypeScript cache.
- A change to a request or answer in `docs/api.md` updates that file in the same change and
  keeps older clients working: Oner Cloud learns a new shape before the interface uses it.
- Local mode never needs the network. Code that reaches Oner Cloud goes through
  `panel/cloud.mjs` and does nothing while signed out.
- For one test file, run `node --test tests/panel-workspace.test.mjs`. For a browser case in an Amp orb, run `PLAYWRIGHT_CORE="$HOME/.cache/oner-playwright/node_modules/playwright-core" node --test --test-name-pattern='subtasks fold' tests/projects-appearance.test.mjs`.
- For the full suite, run `node --test tests/` with the same `PLAYWRIGHT_CORE` path in an orb. Without it, browser tests skip. The desktop test needs the root dependencies installed.
