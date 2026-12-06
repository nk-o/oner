# Publishing to DocsPress

DocsPress is a WordPress plugin that keeps documentation as WordPress posts, so the help center
lives in the site's database, not in a repository. This file holds what the plugin's public
source shows; nothing here was tried on a real site. Before a run depends on it, try each
operation once on a draft, and fill what is missing as [other.md](other.md) says.

`.claude/docs.json` names it with `"platform": "docspress"` and `helpCenter` as
`{ url }`, the WordPress site.

The abilities below (`docspress/search-docs`, `docspress/read-doc`,
`docspress/find-by-reference`, `docspress/create-draft`) and the product references field come
with DocsPress 3.0; a 2.x site has only the REST API. The abilities reach the session through
the WordPress Abilities API, which the site has to expose, and every REST write needs an
application password for a user who can edit the docs. Both are for the user to set up, so the
run asks for them once.

| Operation | DocsPress |
| --- | --- |
| List the tree | the `docs` post type is hierarchical: a documentation, its sections, and their articles, each the child of the one above; page through `/wp-json/wp/v2/docs` with `per_page` and `page` |
| Find | `docspress/find-by-reference` for a `kind:identifier` or a prefix ending in `*`, and `?search=` on the REST list for a label, paged to the end; both match more than the exact text, so read each hit. The abilities stop at 20 results with no cursor, so a list of 20 is incomplete: page the REST search instead |
| Read | `?context=edit` on the article returns `content.raw`, the stored blocks; keep it as `live/<slug>.html`, and its `modified_gmt` as the version marker. `docspress/read-doc` gives the same article as Markdown, for reading only |
| Edit a fragment | each `oldText` copied from `live/<slug>.html` and each `newText` in the same block markup; `node {{skills_dir}}/docs/scripts/apply-edits.mjs <run>/upload/<slug>.edits.json <run>/live/<slug>.html`, then the whole file goes back as `content`, so untouched blocks stay as they were |
| Write a whole body | `content` as HTML, converted from `upload/<slug>.md` by a Markdown converter the session runs on the file, never retyped |
| Drafts | WordPress drafts: `docspress/create-draft` makes a new article unpublished under a `parent_id` and answers its `id` and link; a retry reuses its `request_id` |
| Publish | set the post's `status` to `publish` |
| Upload media | the WordPress media library, `/wp-json/wp/v2/media` |
| Detect drift | the post's `modified_gmt` against the one read |
| Verify | none yet; open each page |

## Links and product references

A link to another article is its permalink path, which a draft has once `create-draft` answers
its link, so new articles are created first, as on Poise. An article's references are the REST
field `docspress_external_references`, one `kind:identifier` per line, read and written in edit
context.

Each article also has a public Markdown copy at its URL with `.md`, which is the published page,
not a draft.
