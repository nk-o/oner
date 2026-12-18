# Working on Oner

Oner is a tracker app: one interface (`ui/`) served by a local Node server (`panel/`), the
Electron desktop app (`desktop/`), the `oner` CLI (`bin/`) and a local MCP server
(`panel/mcp.mjs`). Oner Cloud, a separate closed repository, serves the same interface for team
projects; [docs/api.md](docs/api.md) is the contract between them.

- Personal data lives in `~/.oner/workspace` (`ONER_WORKSPACE` overrides it). A test sets
  `HOME` or `ONER_WORKSPACE` to a temporary directory and never touches the real one.
- After editing `ui/components`, run `npm ci && npm run build` there and commit the built
  `ui/app.js`, `ui/app.css` and `ui/markdown.js`. Oner Cloud serves those files from a release.
- A change to a request or answer in `docs/api.md` updates that file in the same change and
  keeps older clients working: Oner Cloud learns a new shape before the interface uses it.
- Local mode never needs the network. Code that reaches Oner Cloud goes through
  `panel/cloud.mjs` and does nothing while signed out.
- `node --test tests/` runs the tests. Browser tests run when `PLAYWRIGHT_CORE` points at an
  installed `playwright-core`; the desktop test runs after `npm install`.
