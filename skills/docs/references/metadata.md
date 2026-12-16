# Title and metadata

A new article's draft opens with this frontmatter. `lint.mjs` checks each field's presence and
length. An update's `edits/<slug>.json` carries in `meta` only the fields the change is about,
under the same names, and only those that differ from `live/<slug>.json` are written (on Poise,
`scripts/poise/meta.mjs` prepares them), so a value the user edited since the read stays.

```yaml
---
title: Export a report
slug: export-report
type: how-to
collection: Reports
seo_title: Export a report to PDF or CSV | Acme
seo_description: Choose the file format, date range and columns of an Acme report export, and send the file to your inbox when it is too large to download.
excerpt: Download a report as a file, and choose its format, dates, and columns.
keywords: download, spreadsheet, excel
product_refs: screen:reports, setting:export_format, setting:export_columns
sources: src/reports/export-menu.tsx, src/locales/en.json
---
```

## title

The page's H1 and its name in the help center's lists, at most 60 characters. Its form comes
from the type, in [article-types.md](article-types.md). No product name unless the reader
would search for it there, no "How to", no "Guide to", no colon subtitles.

## nav_title

Optional. The article's name in the help center's sidebar, where titles sit in a narrow column
next to each other, at most 32 characters. Write one when the title is longer than four words
or repeats its collection, by **Sidebar labels** in [structure.md](structure.md#sidebar-labels),
which also says when it is "Overview": under **Reports**, "Send a report to your team every week"
is "Weekly email". It names the same thing as the title, never something else.

## slug

Lowercase words and single hyphens, 3 to 48 characters. Built from the title without stop
words or the product name: `schedule-report-email`. A published slug is a URL other pages and
search engines hold. Changing it is a rename and stops for approval.

## seo_title

What a search result shows, 20 to 60 characters. The topic first, then what the reader can do
with it, then ` | ` and the product name. Different from every other article's `seo_title`.

## seo_description

What a search result shows under the title, 110 to 160 characters, one or two full sentences.
It says what the reader can do after reading, with the words they would search for, and
something this page has that the others do not. It promises only what the page itself covers,
not what a linked page does. It never starts with "This article", "Learn", or "Discover".

## excerpt

The line under the title in the help center's lists and search, 40 to 200 characters, one
sentence. It answers "is this the page I need" for someone browsing a collection and for an
agent choosing a page from the site's `llms.txt`, so it describes the thing in the words both
search for, where `seo_description` describes the outcome. Never a copy of either,
and never a copy of the article's first paragraph: a reader who clicks has already read it.

## keywords

Hidden search terms, comma-separated: the words a reader types that the article does not use,
such as "spreadsheet" for an article titled "Export a report", or the name a competing product gives
the feature, and the reader questions as typed when their words are not in the text, such as
"how much does it cost". At most 30, each at most 60 characters. Never a word the title or text
already has, because the search finds that without help.

## product_refs

The parts of the product the article describes, comma-separated `kind:identifier`, taken from
`inventory.json` as the platform file says: every setting a step changes or a table lists,
and the screen, section, or component the article is about. At most 100. They are how the next
**Update** run finds this article, so an article without them is found only by its text.

## collection

The help center collection the article lives in, by its name. A new name is a structure change
and stops for approval.

## sources

The files the article's facts come from, comma-separated. The writer goes back to them when a
reader's question in step 6 needs an answer from the code. It is not published, so a later run
finds articles by their text, not by this field.

## date and version

Only for an entry in `updates/`: the release's date as `YYYY-MM-DD`, which orders the entries,
and its version, such as `2.4.0`. They are written with the entry's other fields.
