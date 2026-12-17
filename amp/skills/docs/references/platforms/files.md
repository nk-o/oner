# Docs kept as Markdown in the repository

The help center is a folder of Markdown or MDX files the product's repository builds into a
site: a `docs/` folder, pages inside a Next.js app, a Docusaurus, VitePress, MkDocs, or Astro
Starlight site, or plain Markdown a host renders. A hosted service that builds the site from the
repository has its own file beside this one: [gitbook.md](gitbook.md), [mintlify.md](mintlify.md). Git does what a help center's tools do elsewhere: the branch is the draft, the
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
| Search | the site's search, in a browser; a site without one has no such check |

## Reading

Work on a branch of the product's repository, never on its default branch. For each article the
job touches, write `live/<slug>.json` with the file (`file`, its path in the repository), its
`url` on the site when there is one, its `productRefs`, and `commit`, the output of
`git rev-parse HEAD` when the run read it. The body stays in the file.

Links and images take the form the articles already there use. For relative links to files,
such as `../account/roles.md`, which the generator resolves, leave `path` out: `body.mjs`
writes the path from each linking article's `file` to the target's `file`, and turns an
`images.json` value that is a path in the repository into the path from each article to it.
For links by URL from the site's root, as some Next.js apps use, set `path`
(`/reports/schedule-reports`), with the base path the site is served under when the generator
does not add it, and give images their root path (`/img/export-menu.webp`).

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
update, and structure change, and step 7 of `SKILL.md` names them in its body. A pull request
that adds an article or changes the structure waits for the user's yes before its merge, as the
stop does on a hosted help center.

1. **New articles first.** Choose each new article's file name and place from the tree, and
   write its `live/<slug>.json` with `file`, and `path` for root links, so every link target
   resolves before any body is written.
2. **Media.** Copy each `media/<file>` the run uses into `media`, and write into
   `images.json` its path in the repository, or its root path, as above. A name `media`
   already holds for a different image is taken by another article: give the new file a name
   of its own rather than replace it, unless the run retakes that same image.
3. **Prepare.** `node <this skill's directory>/scripts/body.mjs <run>` writes `upload/<slug>.md` and
   `upload/<slug>.edits.json`, with images and links filled.
4. **Check for drift.** `git diff --quiet <commit> -- <file>` and `git diff --cached --quiet
   <commit> -- <file>` both exit 0 when the working tree and the index hold the file the run
   read at `commit`; add `product-refs.json` when the docs keep one. Exit 1 means someone
   changed it: read it again; edits still apply when every `oldText` still matches, and a whole
   body stops until the user sees what changed. After the run commits its own write, set
   `commit` to that commit, as each write on a hosted help center replaces its marker. A pull
   or a merge into the branch brings changes the run never read: read the articles again.
5. **Write.** An update runs `node <this skill's directory>/scripts/apply-edits.mjs
   <run>/upload/<slug>.edits.json <file>`, which applies every fragment or none. A metadata
   change is an edit of the frontmatter line, in the same file. A whole body is a frontmatter
   block, written with the keys `frontmatter` maps and ending in `---` and a blank line, into
   `<run>/heads/<slug>.md`, outside `upload/`, which `body.mjs` clears, then `cat
   <run>/heads/<slug>.md <run>/upload/<slug>.md > <file> && echo >> <file>`, since `body.mjs`
   trims the final newline. Either way the article leaves with the draft's whole
   `product_refs` list, in its frontmatter or in `product-refs.json`. Update the navigation
   file when the generator has one.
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
