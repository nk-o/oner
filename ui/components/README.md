Run `npm ci` and `npm run build` here after editing the interface. Commit
`../app.js`, `../app.css`, `../markdown.js` and `NOTICES.txt`. The Node launcher
serves these files and the local font directly. Opening Oner requires no
package manager, build step or external assets.

The build type-checks React and TypeScript, compiles Tailwind utilities and
packages the shared shadcn-style controls on Base UI. Keep literal utility names
in className attributes. The record page loads its Tiptap editor on demand.
The editor keeps Markdown as text so opening a record preserves its original
links, code blocks and unsupported markup.
