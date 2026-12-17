# Writing a platform file

A help center with no file in this folder gets its own platform file before the run's step 1,
in the shape of [poise.md](poise.md) and [files.md](files.md). Put it in the
product's repository, such as `.claude/docs-platform.md`, and set `platform` in
`.claude/docs.json` to its path. Read the platform's API or MCP tool descriptions, not a blog
post about them, and try each operation once on a test article before a run depends on it.

The file opens with the operation table, one row per operation, each naming the tool call or
command. An operation the platform lacks names what the run does instead, and that goes under
`## Platform limits` in `run.md` and into the report as an offer to the user.

- **List the tree.** Collections or sections and their articles, in reading order, into
  `run.md`.
- **Find.** Articles that hold an exact text, and articles that name a product reference. The
  answer is complete: follow every cursor, and record the total the platform answers. A search
  that ranks by meaning never proves an article untouched, so it is not this operation. Without
  an exact search, keep a mirror of the bodies a script syncs, and search that.
- **Read.** An article's metadata and its version marker (a hash, an etag, a revision) into
  `live/<slug>.json`, with `id`, `path` (the link other articles use for it), `url`, and
  `productRefs`. Name the fields the platform answers and keep its own names.
- **Edit a fragment.** Every fragment or none, each `oldText` matching exactly. Without it,
  an update is a whole body written over an exported copy, which needs the export below.
- **Write a whole body.** From `upload/<slug>.md` as a file or an upload, never retyped into a
  call. Where the platform answers a checksum, compare it with the one `body.mjs` printed.
- **Drafts.** Whether a write stays unseen by readers until a publish, and the link that shows
  a draft as the site will. Without drafts, nothing is written before the stop in step 7:
  build `node <this skill's directory>/scripts/preview.mjs <run> --site <help center host and path>`
  and publish `preview/index.html` as a private page when the host can (the Artifact tool), with
  `preview/media/` as its files, and the stop's table links the preview where a draft link
  would go. When the run adds or retakes more than a handful of images, show them to the user
  as one page grouped by article, each with its file name, and change no article until the user
  approves them.
- **Publish.** Several articles in reading order, so an update never links to an article that
  is not yet live, and the `url` each one gets.
- **Upload media.** The URL each file gets, into `images.json` under its file name.
- **Detect drift.** Whether anyone changed an article since the run read it. A version marker
  the platform checks on write is best. Where the platform exports a body to a file instead,
  keep it as `live/<slug>.md` and, before writing an update, export again and run
  `node <this skill's directory>/scripts/drift.mjs <run>/live/<slug>.md <fresh export>`; where it
  answers a checksum, `drift.mjs <base.md> --sha <hex>`.
- **Verify.** How to find the article's body on the published page and how a body link looks
  there, so a script can check text, images, and links after the publish.
  `scripts/poise/verify.mjs` is the model to copy.

- **Search.** The call that ranks published pages as the site's own search does, for the check
  of reader questions after a publish.

Then the parts that differ by platform:

- **Links between articles.** Whether a link is a path or a full URL, and when the path exists.
- **Product references.** Where an article keeps its `kind:identifier` list, and how to find
  articles by it.
- **Limits.** Rate limits and calls in flight, shared by every lane of a run.
- **Blocks.** The syntax of callouts, a stepper, a gallery, a video, and a file download, where
  the platform has them.
- **Annotations.** Whether the platform draws marks over a clean image, and if so its tags, how
  their coordinates are measured, and what the shot list's `boxes` feed. Otherwise the runner
  draws them into the pixels.
- **The changelog.** A feed with one entry per release, or one changelog article, each version
  one `##` with the version and the date, newest first, where a release is an **Update** of
  that article.
- **What readers ask.** The tool that searches the support inbox, when the product has one.
