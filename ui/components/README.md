Run `npm ci` and `npm run build` here after editing the controls. Commit the generated
`../product-controls.js` and `NOTICES.txt`. The panel serves this bundle directly so
installing or opening Oner needs neither a package manager nor a network connection.

The Popover and Select components adapt shadcn/ui's new-york-v4 registry components
to the panel stylesheet. React mounts only inside the pickers. The editor uses Tiptap
with Markdown stored as text, so opening and editing a record does not reserialize
its links, code blocks or unsupported markup.
