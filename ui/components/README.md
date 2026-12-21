Run `pnpm install` on first setup or when dependencies change. Amp orbs already
run it during setup. After each interface edit, run `pnpm build` here. Commit
`../app.js`, `../app.css`, `../markdown.js` and `NOTICES.txt`. The Node launcher
serves these files and the local font directly. Opening Oner requires no
package manager, build step or external assets.

The build type-checks React and TypeScript with `bun check`, compiles Tailwind
utilities and packages the shared shadcn-style controls on Base UI. Keep literal utility names
in className attributes. The record page loads its Tiptap editor on demand.
The editor maps Markdown to Tiptap nodes and keeps the original source for
unchanged blocks. Images and videos use the local Projects endpoint. Shared
files stay on the device until the writer submits the record description.
