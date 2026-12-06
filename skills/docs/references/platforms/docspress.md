# Publishing to DocsPress

DocsPress is a WordPress plugin that keeps documentation as WordPress posts, so the help center
lives in the site's database, not in a repository. This file holds what its public code shows;
nothing here was tried on a real site. Before a run depends on it, try each operation once on a
draft, and fill what is missing as [other.md](other.md) says.

`.claude/docs.json` names it with `"platform": "docspress"` and `helpCenter` as
`{ url }`, the WordPress site.

| Operation | DocsPress |
| --- | --- |
| List the tree | the `docs` post type is hierarchical: a documentation, its sections, and their articles, each the child of the one above; list them through the REST API, `/wp-json/wp/v2/docs` |
| Find | the `find-by-reference` ability for a `kind:identifier` or a prefix ending in `*`; the `search-docs` ability matches words, not exact text, so read each hit |
| Read | the `read-doc` ability returns an article as Markdown by its id; keep its `modified_gmt` from the REST API as the version marker |
| Edit a fragment | none: an update writes the whole content back |
| Write a whole body | the REST API with the content as HTML or WordPress blocks, converted from `upload/<slug>.md` by a script, never retyped |
| Drafts | WordPress drafts: the `create-draft` ability makes a new article unpublished from HTML or blocks under a `parent_id`, and answers its `id` and link; a retry reuses its `request_id` |
| Publish | set the post's status to `publish` |
| Upload media | the WordPress media library, `/wp-json/wp/v2/media` |
| Detect drift | the post's `modified_gmt` against the one read |
| Verify | none yet; open each page |

The abilities come through the WordPress Abilities API, which the site has to expose to the
session, and the REST writes need an application password for a user who can edit the docs.
Both are things only the user can set up, so the run asks for them once.

Each article also has a public Markdown copy at its URL with `.md`, which is the published page,
not a draft.
