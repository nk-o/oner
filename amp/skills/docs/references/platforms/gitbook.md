# Publishing to GitBook

This file covers a GitBook space connected to the product's repository with Git Sync, so the
articles are Markdown files there and every operation follows [files.md](files.md) except what
this file names. A space edited only in GitBook's own editor, with no repository, has no exact
search or fragment edit an agent can reach: write a platform file for it as [other.md](other.md)
says, starting from GitBook's API. Nothing here was tried on a real space; it rests on GitBook's
public docs, so try each step once on a test page before a run depends on it.

`.claude/docs.json` names it with `"platform": "gitbook"` and `helpCenter` in the shape
files.md gives, `dir` being the space's root.

## Layout

- `.gitbook.yaml` in the mapped folder sets `root`, the folder GitBook reads, and under
  `structure` the first page (`readme`, by default `README.md`) and the navigation file
  (`summary`, by default `SUMMARY.md`). Read it first: every path below is relative to `root`.
- `SUMMARY.md` is the tree: a `# Summary` heading, `##` headings for groups, and nested list
  links for pages, each file listed once. A new article is a new line there, and a move is a
  moved line. Without the file, GitBook takes the tree from the folders: keep it that way, since
  a summary that lists only some pages drops the rest from the sidebar.
- Images uploaded in GitBook land in `.gitbook/assets/`. Put the run's images there too, and
  write their repository paths into `images.json`, so `body.mjs` makes each one relative to its
  article.
- Links between pages are relative `.md` paths, so leave `path` out of `live/<slug>.json` and
  let `body.mjs` write them from each article's `file`.

## Pages

- The page title is the first `#` heading of the file, so a whole body starts with `# <title>`
  in its head, after the frontmatter. That H1 is the platform's and stays out of the draft,
  which `lint.mjs` keeps free of one.
- The frontmatter takes `description`, the line under the title, which takes the draft's
  `excerpt`. Keep `product_refs` in `product-refs.json`, as files.md says, until one edit in
  GitBook's editor on a test page shows the key survives the sync back.

## Blocks

GitBook writes its blocks as template tags in the Markdown:

- Callouts: `{% hint style="info" %}` … `{% endhint %}`, with `warning`, `danger`, or
  `success` for the other roles.
- Steps: `{% stepper %}`, each stage in `{% step %}` … `{% endstep %}`, closed by
  `{% endstepper %}`.
- Tabs: `{% tabs %}`, each in `{% tab title="…" %}` … `{% endtab %}`, closed by
  `{% endtabs %}`.

GitBook draws no marks on an image, so the runner draws them into the pixels.

## Drafts and publishing

An edit in GitBook comes back to the repository as a commit, so git's drift check sees it. The
pull request is the review, and its merge into the synced branch publishes, as in files.md.
GitBook's own change requests are its drafts for edits made in its editor; a run writes through
the repository instead.
