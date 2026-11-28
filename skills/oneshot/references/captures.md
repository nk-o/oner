# Captures in the report

Each Before and its After from the run folder's `media/` go into the report as one comparison:
the user drags a divider across it or switches Before, Compare, and After with one click.
[`compare.mjs`](../compare.mjs) builds it, one `--pair <label> <before> <after>` per screen and
width, labelled with the screen and the width. Take the first host that fits:

- **T3 Code**, where `html_render` exists: `--host t3`. Pass the file's text as `html` to
  `html_preview`, then to `html_render` at the `contentHeight` the preview measured. Done when
  the preview's `missingImages` is empty. A recording goes in the reply as
  `![what it shows](<absolute path>)` alone on its line.
- **Codex**, where its `visualize` skill is installed: `--host codex`, written into the run
  folder. Put the `visualize{"path":...}` line it prints alone on a line of the report. It
  re-encodes the captures to fit the app's 1 MB limit and exits non-zero when they still do
  not, so crop them to the part that changed.
- **Claude Code**, where the `Artifact` tool exists: `--host artifact`, publish the file, and
  put its link in the report.
- **Any other host**: `--host file`, linked by its absolute path, and the captures also as a
  Before | After table of images where the host renders images.

Outside T3 Code, a recording joins the same page with `--video <label> <path>`.

The pull request keeps its own Before | After table, per `pr`, because GitHub runs no script.
