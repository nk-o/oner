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
| Find | `?search=` on the REST list for a label, paged to the end, and `docspress/find-by-reference` for a `kind:identifier` or a prefix ending in `*`; both match more than the exact text, so read each hit. The ability stops at 20 results with no cursor, so when it answers 20, page the list with `?context=edit` and match `docspress_external_references` on each article instead |
| Read | `?context=edit` on the article returns `content.raw`, the stored blocks; keep it as `live/<slug>.html`, and its `modified_gmt` as the version marker. `docspress/read-doc` gives the same article as Markdown, for reading only |
| Edit a fragment | each `oldText` copied from `live/<slug>.html` and each `newText` in the same block markup, with its links and images written as their final `href` and `src`, since `body.mjs` fills only Markdown; copy `live/<slug>.html` to `upload/<slug>.html`, run `node <this skill's directory>/scripts/apply-edits.mjs <run>/upload/<slug>.edits.json <run>/upload/<slug>.html`, and send that file as `content`, so untouched blocks stay as they were and a failed write can be retried from the snapshot |
| Write a whole body | `content` as HTML, converted from `upload/<slug>.md` by a Markdown converter the session runs on the file, never retyped |
| Drafts | WordPress drafts: `docspress/create-draft` makes a new article unpublished under a `parent_id` and answers its `id` and link; a retry reuses its `request_id` |
| Publish | set the post's `status` to `publish` |
| Upload media | the WordPress media library, `/wp-json/wp/v2/media` |
| Detect drift | the post's `modified_gmt` against the one read |
| Verify | none yet; open each page |
| Search | the site's search, in a browser |

## Links and product references

A link to another article is its permalink path. A draft has none yet: `create-draft` answers
a link with the post id in its query string, so a link to a new article goes in after the
publish, as an edit with the permalink the article got. An article's references are the REST
field `docspress_external_references`, one `kind:identifier` per line, read and written in edit
context.

Each article also has a public Markdown copy at its URL with `.md`, which is the published page,
not a draft.
