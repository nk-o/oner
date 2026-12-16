# Article types

Each article has exactly one type, which sets its title and skeleton and goes in the frontmatter
`type` field. One feature stays one article: a how-to may end with the table of the settings it
uses, a reference may hold a short task, and either may end with the one symptom readers report.
It becomes two articles when two readers come with different questions, not because two types
would describe it.

| Type | Answers | Title |
| --- | --- | --- |
| `how-to` | How do I get this result? | Verb and object, the reader's goal: "Schedule a report by email" |
| `reference` | What does each part of this do? | The name the interface uses: "Export settings" |
| `guide` | Where do I start? | The outcome of the whole path: "Set up your workspace in Acme" |
| `concept` | How does this work, so I can decide? | The idea as a noun phrase: "How report filters work" |
| `troubleshooting` | Why is this wrong, and how do I fix it? | The symptom in the reader's words: "My export is empty" |
| `changelog` | What changed in this release? | The product and the version: "Acme 2.4.0"; the lines come from the `changelog` skill |

## how-to

1. One or two sentences: the result, and when the reader wants it. Not a restatement of the
   title.
2. `## Before you start`, only when something must be true first. A list of conditions, each
   a fact the reader can check.
3. The procedure. A long task splits into `##` parts named by their own goal, each with its
   own numbered steps.
4. What the reader sees when it worked, when that is not obvious from the last step.
5. One sentence linking the likely next task, when there is one.

The main way to do it comes first. A second way goes under its own heading only when readers
need it.

## reference

Its structure mirrors the interface, so a reader with the editor open finds the part they are
looking at.

1. Two or three sentences: what the part is for, and where the reader finds or adds it.
2. One screenshot of the finished result, the most common configuration.
3. `## Presets` when it ships more than one starting setup, such as presets or templates: with three or more, a table that compares them first; then one line each on what the preset is for, and a screenshot only
   when the presets look clearly different.
4. Settings, in the interface's order, under `##` headings named after the interface's own
   groups. A table per group:

   | Setting | What it does |
   | --- | --- |
   | **Format** | The file the export makes. **PDF** keeps the charts, and **CSV** holds only the numbers. |

   Name the default and the range in the second column when the reader needs them to choose.
   A setting that appears only when another is on says so: "Shows when **Email delivery** is on."
5. `## Blocks` when it holds smaller parts with settings of their own, such as blocks, widgets,
   or fields: each in a line, with a link to its own reference when it has one.
6. A limit or an interaction a reader would trip over goes beside the setting it concerns.
   When it concerns the whole part, it gets a `##` heading that names it.

Settings that many parts share (date range, time zone) belong to one article, by
**One owner for each fact** in [structure.md](structure.md#one-owner-for-each-fact), and the
others say in a line which of them apply and link there. The exception is the setting the reader
opened the page for: which dates the file holds is what someone exporting asks first, so it is
stated on the export's page too.

Describe what the reader sees in each value, and where on the page it lands, rather than what
the value is called: "puts the buttons on the left and the paragraph on the right", not
"places the copy along the bottom".

## guide

One path from nothing to a visible result, with no alternatives. Each `##` part ends with
something the reader can see, and an image shows the final result. It links to how-tos and
references instead of repeating them. What only some readers need, such as moving from another
product or taxes in one country, is an article of its own.

## concept

Prose and, where it helps, one diagram or comparison table. No steps. It ends with links to
the how-tos that use the idea.

## troubleshooting

The title is the symptom in the reader's words, and an on-screen message quoted exactly.

1. The first `##` rules out what isn't the product: an extension or integration, the browser
   cache, a change that isn't saved, editing a different workspace than the live one.
2. Then one `##` per cause, most likely first. Each says how to recognize it and the fix, as
   steps when the fix takes more than one action, simplest fix first.
3. The last `##` is "Contact support", with what to send: the product version, a preview link,
   the page's URL, and a screenshot.

## changelog

The `changelog` skill writes the lines. Where the platform has a release feed, such as Poise's
Updates section, each release is its own entry, created by the **Article** job with the
release's `date` and `version`. Elsewhere one changelog article holds every release, as the
platform file says. An entry holds, in this order:

1. **A lead** of one or two sentences: what the release is about, then what a user must do
   after updating when there is anything (check a renamed setting, replace a removed feature),
   then a link to the article on updating.
2. **An image** of the change a user will see first, when one exists. It is welcome, not
   required, and a release of fixes alone has none. A phone screenshot shows narrow, several
   looks side by side.
3. **Every main change**, so a reader of the feed sees it without a click.
4. **The rest**, below the fold where the platform has one (Poise's `<More />`). Leave the fold
   out when every change is main.

A change is main when a user would look for it or has to act on it: a feature they would
use, a different look or behavior of something they already set up, every removal, and a fix
of a bug many users hit. A refinement to one screen, a small visual tweak, and a fix of a rare
or cosmetic bug go below the fold. When the main part passes about a dozen lines, the cut is too loose.

Each line takes the kind of change, and the kind's word stands once over each run of lines,
which a feed such as Poise's writes itself:

- `new`: something the product could not do before.
- `improved`: something that existed works or looks better, with nothing for the user to do.
- `changed`: something that existed behaves differently in a way the user should check,
  such as a renamed or moved setting, a new default, or a new layout of what they set up.
- `removed`: gone. The line says what happens to what used it.
- `fixed`: a bug, named by what the user saw go wrong.

Order the lines of a block by kind, in the list's order, so each word appears once. A new
feature's line ends with a link to the article that documents it, and that article is updated
in the same run. The platform file has the syntax of the blocks an entry uses.
