# Publishing to Mintlify

A Mintlify site is MDX or Markdown files in a repository with `docs.json` at its root, so every
operation follows [files.md](files.md) except what this file names. Nothing here was tried on a
real site; it rests on Mintlify's public docs, so try each step once on a test page before a
run depends on it.

`.claude/docs.json` names it with `"platform": "mintlify"` and `helpCenter` in the shape
files.md gives, `dir` being the folder that holds Mintlify's `docs.json`. The two files share a
name and nothing else.

## Layout

- Mintlify's `docs.json` is the tree: `navigation` holds groups, often under tabs, anchors,
  or versions, each group a `group` label and a `pages` list of file paths without the
  extension (`reports/export`). A new article is a new entry there, and a move is a moved
  entry. A large file may split into others through `$ref`.
- Links between pages start from the site's root, without the extension
  (`/reports/schedule-reports`), so set that as `path` in `live/<slug>.json`. A link without
  the leading `/` resolves from the page's own folder.
- Images live in the repository, such as `images/`, linked by their root path.

## Pages

The frontmatter takes `title`, `description` (the draft's `seo_description`), `sidebarTitle`
(its `nav_title`), and `keywords`, and accepts any other key, so `product_refs` stays in it.

## Blocks

- Callouts: `<Note>`, `<Info>`, `<Warning>`, `<Danger>`, and `<Check>`.
- Steps: `<Steps>`, each stage a `<Step title="…">`.

Mintlify draws no marks on an image, so the runner draws them into the pixels.

## Checking and publishing

`mint dev`, run in the folder with `docs.json`, serves the site at `http://localhost:3000` to
look at each page. `mint broken-links` checks links and images. A pull request into the
deployment branch gets a preview link from Mintlify's bot on plans that include previews, and
its merge publishes.
