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

Use the first applicable capture reference:

- [T3 Code](t3-code.md#captures) with native HTML output.
- [Codex](codex.md) with the visualization skill installed.
- [Claude Code](claude-code.md#captures) with artifact output.

Otherwise use `--host file` and link the absolute path. Where the client renders images, also
show the captures as a Before | After table. Put each recording on the page with `--video
<label> <path>` unless the chosen reference gives it another format.

The pull request keeps its own Before | After table, per `pr`, because GitHub runs no script.
