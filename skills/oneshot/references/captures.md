# Captures in the report

Each Before and its After from the run folder's `media/` go into the report as one frame that
shows the After, with a switch above it that flips to the Before and back in place, with no
transition, so the eye catches what changed.
This builds it, one `--pair` per screen and width, labelled with both:

```sh
node {{skills_dir}}/oneshot/compare.mjs --host <host> --out <run folder>/media/compare.html \
  --pair "<screen>, <width> px" <before.png> <after.png>
```

A new screen has no Before: it goes in as `--shot "<screen>, <width> px" <after.png>`.

Take the first host that fits:

- **T3 Code**, where `html_render` exists: `--host t3`. Pass the file's text as `html` to
  `html_preview`, then to `html_render` at the `contentHeight` the preview measured. Done when
  the preview's `missingImages` is empty. A recording goes in the reply as
  `![what it shows](<absolute path>)` alone on its line.
- **Codex**, where its `visualize` skill is installed: `--host codex`, written into the
  thread's visualization directory when it is among the writable roots, else the run folder.
  Copy the line it prints into the report exactly, alone on its line: it carries invisible
  characters Codex needs to render it. It re-encodes the captures to fit the app's 1 MB limit
  with `sips` or ImageMagick, and exits non-zero when they still do not fit, so crop them to
  the part that changed. A recording too large for the limit goes on a `--host file` page
  linked by its absolute path.
- **Claude**, where the visualize MCP's `show_widget` exists, as in the Claude desktop app and
  claude.ai: `--host claude`. Call its `read_me` first, then `show_widget` with the file's text.
- **Claude Code**, where the `Artifact` tool exists: `--host artifact`, publish the file, and
  put its link in the report.
- **Any other host**: `--host file`, linked by its absolute path, and the captures also as a
  Before | After table of images where the host renders images.

Outside T3 Code, a recording joins the same page with `--video <label> <path>`.

The pull request keeps its own Before | After table, per `pr`, because GitHub runs no script.
