# Docs kept as Markdown in the repository

The help center is a folder of Markdown files the product's repository builds into a site: a
`docs/` folder, a Docusaurus, VitePress, MkDocs, or Astro Starlight site, or plain Markdown a
host renders. Git does what a help center's tools do elsewhere: the branch is the draft, the
pull request is the review, the merge publishes, and the history shows drift.

`.claude/docs.json` names it:

```json
"platform": "files",
"helpCenter": {
  "dir": "docs",
  "media": "docs/images",
  "url": "https://docs.example.com",
  "frontmatter": { "title": "title", "nav_title": "sidebar_label", "seo_description": "description", "keywords": "keywords" }
}
```

`dir` holds the articles, `media` the images they reference, `url` the published site when
there is one. `frontmatter` maps the draft's fields in [metadata.md](../metadata.md) to the
keys the site generator reads, taken from its docs and from the articles already there. A field
the generator has no key for, often `excerpt` or `seo_title`, stays out of the file, and
`run.md` says so once.

| Operation | Files |
| --- | --- |
| List the tree | the generator's navigation file (`sidebars.js`, `mkdocs.yml`, `_meta.json`, a config's `sidebar`), else the folders and each file's order field, else `git ls-files <dir>` |
| Find | `git grep -n -F` for exact text, and for product references below |
| Read | read the file |
| Edit a fragment | `scripts/apply-edits.mjs` |
| Write a whole body | the frontmatter block, then `upload/<slug>.md` |
| Drafts | none: the branch is the draft, and nothing is live before the merge |
| Publish | the merge of the pull request, through the repository's own release |
| Upload media | copy into `media` |
| Detect drift | `git log` and `git diff` on the file since the commit the run read it at |
| Verify | the site's own build or link check, and the built page |

## Reading

Work on a branch of the product's repository, never on its default branch. For each article the
job touches, write `live/<slug>.json` with the file (`file`, its path in the repository), the
link other articles use for it (`path`: a relative file path or a site path, whichever the
articles already there use), its `url` on the site when there is one, its `productRefs`, and
`commit`, the output of `git rev-parse HEAD` when the run read it. The body stays in the file.

## Finding the articles a change touches

For each line of `inventory-diff.txt`, run `git grep -n -F` in `dir` for its interface label,
its id, and the old label when the change renamed it, one `-e` per term. Git searches every
file, so the answer is complete. A label that wraps across two lines in the source is found by
a shorter part of it.

## Product references

Each article keeps its references as `product_refs: kind:identifier, ...` in its own
frontmatter, so `git grep -l -F 'screen:reports' -- <dir>` lists the articles that describe the
Reports screen. Where the generator refuses a key it does not know, keep one
`<dir>/product-refs.json` instead, slug to list, and search that.

## Writing

There is no stop before writing: the pull request is where the user sees every new article,
update, and structure change, and step 7 of `SKILL.md` names them in its body.

1. **New articles first.** Choose each new article's file name and place from the tree, and
   write its `live/<slug>.json` with `file` and `path`, so every link target has a path before
   any body is written.
2. **Media.** Copy each `media/<file>` the run uses into `media`, keeping its name, and write
   into `images.json` the reference an article uses for it, in the form the articles already
   there use.
3. **Prepare.** `node {{skills_dir}}/docs/scripts/body.mjs <run>` writes `upload/<slug>.md` and
   `upload/<slug>.edits.json`, with images and links filled.
4. **Check for drift.** `git log --oneline <commit>..HEAD -- <file>` and `git diff --quiet --
   <file>` print nothing when nobody changed the article since the run read it. Otherwise read
   it again: edits still apply when every `oldText` still matches, and a whole body stops until
   the user sees what changed.
5. **Write.** An update runs `node {{skills_dir}}/docs/scripts/apply-edits.mjs
   <run>/upload/<slug>.edits.json <file>`, which applies every fragment or none. A metadata
   change is an edit of the frontmatter line, in the same file. A whole body is a frontmatter
   block, written with the keys `frontmatter` maps and ending in `---` and a blank line, into
   `upload/<slug>.head.md`, then `cat <run>/upload/<slug>.head.md <run>/upload/<slug>.md >
   <file> && echo >> <file>`, since `body.mjs` trims the final newline. Update the navigation file when the generator has one.
6. **Check the site.** Run the site's build or link check when the repository has one, open
   each new or changed page in the built site, and look at its images there. Commit, push, and
   open the pull request with the `pr` skill, its body listing each article with what changed.
7. **Publish** is the merge, through the repository's own release. After the deploy, open each
   page at its `url`.

## The changelog

The docs keep one changelog article, each version one `##` with the version and the date,
newest first. A release is an **Update** of that article, not a new entry.

## Annotations

The site shows images as they are, so the runner draws every mark into the pixels, as
**Annotations in the image** in `screenshots.md` says. A callout, a stepper, or a gallery is
used only where the generator has one, in its own syntax.
