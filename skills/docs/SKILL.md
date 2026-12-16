---
name: docs
description: >-
  Writes and maintains a product's help articles for its users, in a hosted help center or as
  a docs site kept in the repository: one article, an update after a code change or a release, a
  change to the tree of collections and articles, a changelog entry published there, and, once
  per product, the whole set. Use when asked to write, update, review, or restructure help
  articles or user docs, or to refresh them after a release. For a README or a repository's
  developer docs, use `humanizer` or edit them directly. For the text of release notes alone,
  use `changelog`.
argument-hint: "[the article, the change or release range, or the structure to change]"
---

# Docs

The reader is a user of the product in the middle of a job: someone who wants a report in their
inbox every Monday, not a developer who wants to know how the scheduler is built. Every article
covers one subject that reader asks about, in the words the product's interface uses, and stops
when their question is answered. A page that describes everything the code can do, in the order the
code does it, is not documentation. It is the code read aloud.

## Where things live

Published docs live on the platform `.claude/docs.json` names: a hosted help center, or
Markdown files in the product's repository that a site builds. Every step that reads or writes
an article does it through that platform's file, below.

A run works in `NNN-docs-<slug>/` in the project state directory printed by
`node {{skills_dir}}/oneshot/project-state.mjs "$PWD" --create`. Nothing in the folder is committed. A folder whose
`run.md` reads `Status. running` or `waiting` is a run in progress: continue from its first
open checklist line instead of opening a second one.

```
run.md              job, status, the reader questions, the article checklist
tree.json           Structure and Full build: the planned sidebar
inventory.json      the product's inventory command output
inventory-before.json  Update: the same at the older end of the range
inventory-diff.txt  Update: what changed between the two ends of the range
live/<slug>.json    an article's id, version marker, path, url, and metadata as read; each write
                    replaces its marker, and a publish adds the url
articles/<slug>.md  a new article or a full rewrite, with frontmatter metadata
updates/<slug>.md   a new entry of a release feed (Poise's Updates section), with the same frontmatter plus date and version
edits/<slug>.json   an update of an existing article: fragments, metadata, product references
images.json         the URL each uploaded file in media/ got
upload/             what the scripts prepared for each write
shots.json          the shot list
media/              screenshots, recordings, and each shot's boxes
```

No model retypes the body of an article that already exists, because its copy drops an indent, a
URL character, or a line, and nothing notices until a reader does. A search finds the article,
an edit changes a fragment of it, and a write sends a file a script prepared. Where the platform
has no tool for a step, such as exporting a body to a file, write it in `run.md` under
`## Platform limits` and in the report as an offer to the user, and take the path the platform
does support.

`run.md` opens with `Job.`, `Status.` (`running`, `waiting`, `done`, `stopped: <reason>`), and
`Help center.` lines,
then the reader questions, per [references/structure.md](references/structure.md#reader-questions),
and the checklist, one line per article, ticked when the article is live:

```
- [ ] `export-reports` · how-to · Export a report · new · draft
```

The fields are slug, type, title, action (`new`, `update`, `move`, `rename`, `delete`), and
state (`planned`, `draft`, `checked`, `published <id>`). After the checklist, `## Findings for
the product` lists what the run found wrong in the product itself (a label that misleads, help
text the code contradicts, broken demo content), each with its `file:line`, for the user to
take to the product's team.

The product's repository holds one contract, `.claude/docs.json`. Read it first.

| Key | Holds |
| --- | --- |
| `product` | the product's name as readers know it |
| `audience` | one sentence on who reads the docs and what they already know |
| `language` | the article language |
| `platform` | `poise`, `files`, `gitbook`, `mintlify`, `docspress`, or the path of a platform file in the repository; without it the help center is Poise, as in every file written before this key |
| `helpCenter` | where the articles live, in the shape the platform file gives: `{ workspace, id, url }` in Poise, `{ dir, media, url, frontmatter }` for files |
| `inventory` | the command that prints every user-facing setting, screen, or option with its interface label, as JSON |
| `serve` | `{ command, url }` to run the product for screenshots |
| `start` | the steps every procedure opens with, the way into the product's settings |
| `shots` | values to copy into the run's shot list, such as `viewport` and the URLs of admin screens; fill `{placeholders}` at run time |

When the file is missing, write it with the user: read the repository for everything it can
tell (a `.gitbook.yaml` means `gitbook`, a `docs.json` with `navigation` or a `mint.json` means `mintlify`, another
docs folder or site generator's config means `files`), and ask only for the help center when the
repository shows none, and for the audience.

## The platform

Read the platform's file in [references/platforms/](references/platforms/) before step 1:
`poise.md`, `files.md` for Markdown or MDX in the repository (a docs folder, a Next.js app, a
static site generator), `gitbook.md`, `mintlify.md`, `docspress.md`, or the file `platform`
names. For a platform with no file yet, write one first, as
[references/platforms/other.md](references/platforms/other.md) says. Each platform file names
how it does these operations, and the steps below use these names:

| Operation | What the run gets |
| --- | --- |
| List the tree | collections and their articles in reading order, into `run.md` |
| Find | every article that holds an exact text or names a product reference, never a search ranked by meaning |
| Read | an article's body for the run to read, and its metadata and version marker into `live/<slug>.json` |
| Edit a fragment | every fragment of an edits file applied, or none |
| Write a whole body | `upload/<slug>.md` stored as sent |
| Drafts | whether a write stays unseen until a publish, and the link that shows a draft |
| Publish | articles made live in reading order, each with its `url` |
| Upload media | the URL or path each file in `media/` gets, into `images.json` |
| Detect drift | whether anyone changed an article since the run read it |
| Verify | a check of the published pages against the drafts |
| Search | the site's own search, ranked as its readers and the chat widget get it |

A run of more than a few articles splits into lanes of subagents. Read
[references/agents.md](references/agents.md) before the first delegation.

## 1. Pick the job

| Request | Job |
| --- | --- |
| A new article, or one rewritten | **Article** |
| A product change, a code change, or a release range that made articles wrong | **Update** |
| Collections, order, or article titles to change, or a sidebar that is hard to find things in | **Structure**: read [references/structure.md](references/structure.md), write the tree as it should be into `tree.json`, and pass its check before the stop in step 7 |
| Release notes to publish in the help center | **Changelog**: take the entry `changelog` wrote for this release, or run `changelog` first when there is none, then shape it as the changelog section of [references/article-types.md](references/article-types.md) says: **Article** for a new entry where the platform has a release feed (Poise's Updates), else **Update** of the one changelog article |
| Docs for a whole product, or a rebuild of all of them | **Full build**: read [references/full-build.md](references/full-build.md) and follow it instead of the steps below |

Open the run folder and write `run.md`. Done when its checklist names every article the job
will touch. For **Update** that list is whole only at the end of step 2, so step 1 is done once
`run.md` names the job and the help center.

## 2. Ground

- Run the `inventory` command into `inventory.json`.
- List the tree into `run.md`, and read every article the job touches into `live/`, as the
  platform file describes. Find those articles with the platform's find, never by reading
  every article and never with a search that ranks by meaning.
- Write the reader questions into `run.md`, per
  [references/structure.md](references/structure.md#reader-questions); for **Update**, only the
  ones the change bears on. The article answers each one or `run.md` marks it out of scope.
- For **Update**, start from the product, not from the commit messages. Run today's
  `inventory` command against both ends of the range, the older tree checked out in a detached
  worktree, so both outputs have one shape, and diff the two:

  ```bash
  node {{skills_dir}}/docs/scripts/inventory-diff.mjs <run>/inventory-before.json <run>/inventory.json > <run>/inventory-diff.txt
  ```

  It compares every entry at every depth, a setting of a component nested inside another
  included, and lists an added entry with everything under it. When the inventory itself leaves
  out something a user sees, such as the settings of nested components or which go inside which,
  fix the product's inventory command first: a diff cannot show what the inventory omits. A
  commit message is a hint, not proof; read the code diff only for behavior no inventory
  entry shows, such as where a button now sits.
- For each line of the diff, list the articles that name its product reference and search every
  article's text for its label and id, the old ones too when the range renamed it, as
  "Finding the articles a change touches" in the platform file says. Every article either lookup
  returns goes on the checklist, and so does every image in it that shows a changed label,
  default, or layout: it is shot again. A change no article mentions is a candidate for a new
  article, not a silent pass.
- Read the code each article describes: the files themselves, not a summary. A label, a
  default, a range, and a condition come from the inventory. What the setting does on the page
  comes from the code and from looking at the running product.

Done when every fact the article will state has a source: an inventory entry, a `file:line`, or
a screenshot. List the files in the draft's `sources` field.

## 3. Shape the article

For a new article, read [references/structure.md](references/structure.md) and find the article
that already owns the subject. When there is one, the answer is a `##` there, not a new article.
Otherwise place the new one in the tree.

Read [references/article-types.md](references/article-types.md). Give the article exactly one
type, and take that type's skeleton. Write the headings and one line under each before any
prose. Then write the title and metadata by [references/metadata.md](references/metadata.md).

Done when the draft holds frontmatter and a skeleton whose headings a reader could scan to
find their answer.

## 4. Write

Read [references/writing.md](references/writing.md) every run, before the first sentence. Its
rules are what separate a help article from a generated one.

For **Update**, change only the sentences the product change made wrong, as `edits/<slug>.json`:

```json
{
  "id": "<article id>",
  "hash": "<version marker from live/<slug>.json>",
  "edits": [{ "oldText": "click **Export CSV**", "newText": "click **Export**, then **CSV**" }],
  "meta": { "excerpt": "<only a field the change is about>" },
  "product_refs": ["screen:reports", "setting:export_format"],
  "sources": ["src/reports/export-menu.tsx"]
}
```

Each `oldText` is copied from a line the lookup or the read returned, as short as still occurs
once in the article, and each `newText` is what replaces it. Every other line stays as it is, so
the edits are the whole diff. Write the article as `articles/<slug>.md` with its `id` only when
the change rewrites most of it; its images that stay keep their URLs, which the platform's verify
checks by file name. `meta` holds a field only when the change is about it, and `product_refs` the
article's full list.

## 5. Screenshots

Read [references/screenshots.md](references/screenshots.md). Decide which images the article
needs by **When an image belongs** there. With none, this step is done. Otherwise add them to
`shots.json`, in the format of [references/shot-list.md](references/shot-list.md), and run:

```bash
node {{skills_dir}}/docs/scripts/shoot.mjs <run>/shots.json
```

Open every image the run wrote and compare it with its alt text. A shot with placeholder
content, with a script not yet in its visible state, or with proportions off at the size the
help center shows it is retaken, as `screenshots.md` says. Done when each image shows what its
alt text says and the article's steps still work with the images removed.

The user sees the images with their marks where the article is: a new article's in its draft
at the stop in step 7, an update's on the page the report links.

## 6. Check

1. `node {{skills_dir}}/docs/scripts/lint.mjs <run>/articles <run>/edits` exits 0, with
   `<run>/updates` added when the run has one.
2. Every interface label in bold exists in `inventory.json` or in a screenshot, spelled the same.
3. A fresh reader. Give a subagent the article and its images alone, no code and no
   conversation, and ask it to list every step it could not follow, every term it met
   undefined, every question the article left open, every image that disagrees with its text,
   and every sentence it would cut. It reads; it does not operate the product, because the
   steps end on **Save** in a real account. Its questions are leads: answer from the code the ones a user would ask,
   and leave out what the product does not do unless a reader would look for it. Ask again
   until it lists nothing a reader would need. For an update, the reader gets the article as the
   platform's read returns it and its `edits/<slug>.json`, and reads the article with the edits
   applied; what it finds changes the edits file before any write.
4. Run step 4 of the `humanizer` skill, **Still-AI check**, on the article: list what still
   reads as machine-written, then fix each one. Where its catalogue and `writing.md` differ,
   as on dashes in ranges and bold lead-ins, `writing.md` wins for help articles.
5. For **Update**, each edit changes only what the product change made wrong, and its `meta`
   names only the metadata fields the change is about (on Poise,
   `node {{skills_dir}}/docs/scripts/poise/meta.mjs <run>` prints them per article). An updated
   article keeps the `id` from `live/`.

Tick each article as `checked` in `run.md`.

## 7. Write, stop where it must, publish

Stop and ask, by the question routing in `AGENTS.md`, before any of these:

- Publishing a new article, or a new part of a published article in place of one the user asked
  for. The stop shows the part's text, since it has no draft link.
- **Update** or **Structure** deleting, renaming, or moving an article, or adding a section or
  collection.
- In a full build, the structure proposal and the pilot.

On a platform where the merge of a pull request publishes, as with `files`, the pull request is
the stop for the first two: its body names each new article and each structure change, and the
run writes them without asking.

An update of a published article on a hosted help center is not held for review: a draft
cannot always be taken back to the published version, so it is written only when it is about
to be published, and a correction the user asks for afterwards is the next round. Each article
is written once.

1. **New articles first.** Write every new article as a draft, in the order and from the files
   the platform file describes: created first so every link has a path, then its body, metadata
   and product references, each write checked. Its draft link shows it as the site will, blocks
   and annotations included. On a platform without drafts, nothing is written before the stop,
   and the stop links the preview the platform file describes.
2. **Stop** when the list above asks for it, with one table: each new article's title and
   draft link, each update and structure change with one line on what changes,
   and its action. Set `Status. waiting` while it waits. A change the user asks for to a new
   article is another write to its draft; to an update, a change to its `edits/<slug>.json`.
   With nothing on the list, there is no stop.
3. **Write the updates** from `upload/`, as the platform file describes, after the yes or at
   once when there was no stop, and check with the platform's drift check that no article
   changed since its last read or write.
4. **Publish** every article together, in reading order, so an update never links to an article
   that is not yet live. Write each article's id into its checklist line, and run the
   platform's verify until every page matches. The report lists every published article with
   its URL and its draft link.
5. **Search** for every reader question the run touched, worded as in `run.md`, and write the
   article's place into the table. People and the chat widget reach an article this way, so it
   belongs in the first three. When it is not, put the question's own words into its excerpt,
   first sentence, or `keywords` in one more write, publish, and repeat the search once. What
   still misses goes into the report, with a better title when that is the cause, since a rename
   waits for a yes. Where no tool reaches the site's search, `run.md` says so.

Done when every checklist line reads `published <id>`, or names what it waits on, and every
touched question has its place in the search, or `run.md` says the site's search is out of reach.
Set `Status. done`.
