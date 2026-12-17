# Publishing to a Poise help center

The Poise MCP server is the way in, and its tool descriptions and `get_article_format` are the
reference for every field and block. Read those, not a copy here. This file holds only
the order a run takes through them and what the run keeps in its folder. Tools take `workspace`
when the user belongs to more than one, and the help center id from `.claude/docs.json`.

Check the session's tool list at the start of the run. Without `search_article_text`,
`edit_article`, `save_article`, `add_article_media`, and `publish_articles`, stop and tell the
user. When `get_article` already
answers `editUrl` the server is current and the session started before its update: a new
session gets the new tools. A `get_article` without `editUrl` means a server older than this
skill: stop.

| Operation | Poise |
| --- | --- |
| List the tree | `list_help_centers` |
| Find | `list_articles` with `productRef`, `search_article_text` |
| Read | `get_article` into `live/<slug>.json` |
| Edit a fragment | `edit_article` from `upload/<slug>.edits.json` |
| Write a whole body | `create_upload`, then `save_article` with `markdownUploadId` |
| Drafts | yes: every write lands in the draft, and `editUrl` shows it as the site will |
| Publish | `publish_articles` |
| Upload media | `add_article_media` and the upload tools |
| Detect drift | `get_article` with `ifNoneMatch` |
| Verify | `scripts/poise/verify.mjs`, until it prints `all … pages match` |
| Search | `search_articles`, which ranks published articles as the public site does, and `search_knowledge` with the widget's `channel`, the passages the chat widget answers from |
| What readers ask | `search_tickets` |

## Reading

Pull the tree the job touches with `list_help_centers` into `run.md`. For each article the
lookups below return, call `get_article` and save `live/<slug>.json` flat, in the tool's own
field names: `id`, `path`, `editUrl`, `hash`, `markdownSha256`, `state`, and `productRefs`
from the top level; `title`, `navTitle`, `slug`, `excerpt`, `seoTitle`, `seoDescription`, `keywords` from
`draft`; `url` from `published`. `meta.mjs` refuses a file that keeps `draft` nested. The body
stays in the help center: read it from the result and never write it into a file (see **What
the tools cannot do yet**). Never ask for `include: ["html"]`.

An article in state `changed` has edits someone made in the dashboard and has not published.
Read it again with `include: ["published"]`, show the user how the draft differs from the
published text, and write over it only after they say so.

Search the support tickets with `search_tickets` for the feature's label and the word users
use for it.

## Finding the articles a change touches

Never read every article to find the ones that mention something. For each line of
`inventory-diff.txt`:

- `list_articles` with `productRef` for its reference, or a prefix ending in `*`.
- `search_article_text` for its interface label, its id, and the old label when the change
  renamed it, as one regex with alternatives where it can. It cuts a long line; an `oldText`
  comes from `get_article`'s draft, never from a cut line.

Follow `nextCursor` until it is `null`, write the first page's `total` and `scanned` into
`run.md`, and repeat a search that answers `complete: false` until it says `true`.
`search_articles` and `search_knowledge` rank by meaning and never prove an article untouched.

## Product references

A reference is `kind:identifier`: the inventory entry's category in the singular and its id, so
an inventory line turns into a reference without guessing, with one spelling per help center.
Every article a run writes leaves with the references of every inventory item it describes,
set as `productRefs` on `save_article` from what `meta.mjs` prepared. An article the run reads and
finds without references gets them in the same pass, so the next update finds it without a
text search.

## Limits

Every session and subagent of one MCP app shares the member's hourly budget (`search_article_text`
costs five calls of it) and its four calls in flight, so all lanes of a run together keep four calls going at most, and uploads run in one
lane. A refusal says what to wait for; wait, then send the same call again. A refused
`add_article_media` keeps its staged file: retry with the same `uploadId`.

## Writing

New articles go through steps 1 to 5 before the stop in step 7 of `SKILL.md`, which links each
one's `editUrl`. Updates of published articles go through steps 2 to 5 only after it, right
before the publish, so each article is written once.

A draft the run already wrote may have been changed in the dashboard since: the owner moves a
mark, resizes a table, rewords a line. Before writing a draft again, read it with `get_article`
and `ifNoneMatch` set to the `hash` in `live/<slug>.json`. `notModified` means it is the run's
own text. A full answer is the owner's: fold its `draft.markdown` back into
`articles/<slug>.md` under the same frontmatter, with each image URL turned back into
`media/<file>` through `images.json`, check that `body.mjs` rebuilds it byte for byte, and
write its `hash` into `live/`. Only then make the run's own change on top of it.

1. **New articles first.** Create each new article with its title and the draft's `slug` and no
   body. Write its `id`, `hash`, `editUrl` and the `path` the answer holds into
   `live/<slug>.json`, so every link target has a path before any body is written.
2. **Prepare.** `node <this skill's directory>/scripts/body.mjs <run>` fills each `media/<file>`
   from `images.json` and each `[Title](article:<slug>)` with the target's path, drops
   `lint-ignore` comments, and writes `upload/<slug>.md` (whole bodies, with their checksum) and
   `upload/<slug>.edits.json` (updates). `node <this skill's directory>/scripts/poise/meta.mjs <run>`
   writes `upload/<slug>.meta.json` with only the fields that differ from `live/<slug>.json`.
3. **Check for drift.** `get_article` with `ifNoneMatch` set to the hash in `live/<slug>.json`.
   `notModified` means nobody touched the article since the pull. Otherwise edits still go
   through `edit_article` with the new hash, since every `oldText` must match exactly and a
   rewritten fragment refuses the whole call; a whole body stops, and the user sees what changed
   before anything overwrites it.
4. **Write.** An update sends `upload/<slug>.edits.json` through `edit_article`. A whole body
   goes as a file: `create_upload` with `text/markdown`, `curl -X PUT` of `upload/<slug>.md`,
   then `save_article` with `markdownUploadId` and the printed checksum as
   `expectedMarkdownSha256`. Metadata and references go from `upload/<slug>.meta.json`
   through `save_article`. Every write answers a new `hash`, and the next write to the
   same article sends that one: write it into `live/<slug>.json` as soon as it comes back.
   Nothing is retyped from a draft into a tool call.
5. **Confirm.** A whole body's `markdownSha256` matches the checksum `body.mjs` printed. An edit
   has no copy to compare: `edit_article` applies every fragment or none, and `verify.mjs`
   checks the page after the publish. On a mismatch or `normalized: true`, read the article,
   compare it with the draft, and fix what changed the meaning.
6. **Publish** with `publish_articles` in reading order, and write each answered `url` into
   `live/<slug>.json`, which `node <this skill's directory>/scripts/poise/verify.mjs <run>` fetches.

A new article the user turns down at the stop is reworked as another write to its draft, or
deleted with `delete_help_center_item`. An update of a published article is never left as a draft for the
user to judge: no Poise tool restores a draft to its published version, and a reverse edit
cannot undo every fragment.

An article `edit_article` refuses because its Markdown cannot reproduce its content stays as it
is, and `run.md` lists the change for the user to make in the dashboard.

Images, recordings and files go up through the upload tools in one lane, and each returned URL
goes into `images.json` under its file name in `media/` at once. A file two articles share is
uploaded once. Annotations are the image's `<Frame>` tags; **Annotations Poise draws** below
says which to use.
Leave `color` off the Frame, so the marks take the help center's accent, unless that accent is black, white or gray: marks in a neutral color read as part of the screenshot, so every Frame with marks takes `color="red"`. Record the choice in `run.md` so every lane uses it.

The sidebar keeps every top-level collection open and every child collection closed until a
reader opens it or an article inside it. A collection page lists its articles and child
collections itself. Write its text with `save_collection`'s `markdown`. An image on the page is
uploaded through any article of the run with `add_article_media`, and its URL goes into the
page's Markdown.

## Links between articles

A link is the target's path, never its full URL: Poise opens full URLs in a new tab. The path
exists from the draft's creation, which is why new articles are created first. `verify.mjs`
finds a body link by the attribute Poise puts on it (`data-article`), because the sidebar links
every article of the collection and a bare `href` search always passes.

## Blocks

`get_article_format` has the syntax of every block. The ones the references name:

- `<Frame>` around an image: its marks, a `caption`, a `width`, and `frame="on"` for the larger
  frame a panel crop takes. `<Gallery>` sets images side by side, `<Video>` plays a muted loop
  like a GIF, `<File>` offers a download.
- Callouts by role: `<Info>`, `<Tip>`, `<Note>`, `<Warning>`, `<Danger>`, `<Check>`.
- `<Steps>`, the stepper for short stages.
- `<Changes>` and `<More />` for an entry of the Updates section, below.

Poise turns a bare name that ends like a domain into a link, which is why `lint.mjs` asks for
backticks around `DESIGN.md`.

## The Updates section

Each release is its own entry in the help center's Updates section, created by the **Article**
job from `updates/<slug>.md`, whose frontmatter adds the release's `date` and `version`.
`meta.mjs` sends both with the entry's other fields. The entry's lead and image follow the
changelog section of `article-types.md`; its lines go into blocks:

1. **Every main change** in a `<Changes>` block, so the Updates feed shows it without a click.
2. **`<More />`, then the rest** in a second `<Changes>` block. The feed folds what is below
   More behind one "Show N more changes" line. Leave More out when every change is main.

Each line takes its kind of change (`new`, `improved`, `changed`, `removed`, `fixed`), and the
feed writes the kind's word over each run of lines. A phone screenshot goes in a narrow
`<Frame>`, several looks side by side in a `<Gallery>`.

## Annotations Poise draws

Poise draws `<Area>`, `<Spotlight>`, `<Pointer>`, `<Marker>`, `<Arrow>` and `<Line>` inside the
image's `<Frame>`, in percent of the image, and scales them with it in the lightbox; on a phone
a Pointer turns into a numbered badge at its point with its label listed under the image. The
shot is a clean image with `"annotations": "platform"`, as `screenshots.md` says.

The same calm style as in an image: one focus per image, at most two kinds of marks, one colour
for all of them (the help center's accent), and no mark where the image shows a result. Lint
checks the limits it can count.

| Tag | Use it when | Not when |
| --- | --- | --- |
| None | The image shows a result: a screen as users see it, a layout, a chart. | |
| `<Spotlight>` | The image is large and the text is about one part of it: a settings group on a full screen, one card in a grid. Two only for a setting and the part it changes; Poise cuts both out of one shade. | The part is most of the image. |
| `<Area>` | Similar elements sit next to the one the text names, such as a group of settings in a long panel. A label, when it adds a name the image lacks, of at most four words. | The target is a small icon, which an outline hides. |
| `<Pointer>` | One control or region needs its name beside the image: a label of one to four words, the control's own label or what it does. On a phone it becomes a numbered note, so it reads alone. | The image is a crop of that one control. |
| `<Marker>` | The order of actions on one screen matters, two or more of them. Or a tour of a whole screen: one numbered Marker per region, at most six, matching a table or list beside the image. Its text is listed under the image and takes **bold** for labels. | The path to the screen: the steps already say it. |
| `<Arrow>` | The target is small or easy to miss, an icon or a toggle, and nothing else isolates it. It comes from empty space and its point lands on the icon. | A Spotlight already isolates it. |
| `<Line>` | Rarely: it joins two marked points, such as a setting and the part of the screen it changes, where the eye would not link them. | Anything an Area beside the setting already says. |

A tour of a screen, such as the parts of an editor, marks its three to six regions, never every
control: Pointers named after the regions, each with a `side` that sends its label to the
nearest free edge so no two labels meet, or numbered Markers that a list beside the image
names. Before keeping marks, look at the image at the size the help center shows it: two marks
whose labels or badges touch are one too many.

A setting and its effect on one screen take two Spotlights, one on the setting and one on the
part of the screen it changes, as two bright areas do in an image. Never an Area in the shade:
an outline in the dark reads as a mistake.

Coordinates come from the shot's boxes, each measured for the mark it feeds:

- A Spotlight takes its box as it is, room included. A part and what sits on it, such as a card
  and the badge over its corner, are one box of both selectors. When the room would reach the
  next element, such as a card in a grid whose gap equals `pad`, or the next row of a tight
  panel, lower that box's `pad` to half the gap, so the edge falls in the gap and never on the
  neighbor.
- An Area takes a box of its own with `pad: 8`, as a drawn outline does.
- A Pointer's label sits outside the screenshot, in the frame's margin, so its point decides
  what the line crosses. For a control in a sidebar at the image's side, the point goes on that
  edge of the image, level with the control (`x` about 97 for the right edge, `side="right"`;
  about 3 for the left, `side="left"`), so the line runs from the margin straight to it and
  covers nothing. For a toolbar button or anything on the canvas, the point goes on the
  element's top edge with `side="top"`, or its bottom edge with `side="bottom"` when the
  element sits low, so the line drops onto it from the margin. Never a point in the middle of
  the picture with a sideways label, whose line crosses the content.
- A Marker's point sits in empty space beside the control, inside the same panel or toolbar,
  because it draws a solid badge centred on its point, and so does a Pointer on a phone.
- An Arrow takes a box with `pad: 4`, so its tip lands on the control and not a spotlight's
  margin away. The tip sits on that box's edge facing its tail, and its tail in empty space on
  the side the arrow rules in `screenshots.md` name.

Look at each mark in the draft through its `editUrl` before publishing. The dashboard needs the
user's sign-in, so open it in the user's own browser through the `browser-skill` skill, never a
fresh one, which lands on the sign-in page. Without `bsk`, the stop or the report names the
images for the user to look at.

## What the tools cannot do yet

- **Export.** No tool writes an article's body to a file, and the public `<url>.md` is
  converted from the published page, so it is no copy of the draft. A run keeps no body of an
  existing article: an update goes through `edit_article`, and a full rewrite is a new body the
  writer authors, keeping the URLs of images that stay. Write this under `## Platform limits` in
  `run.md`.

When a step needs a tool the session lacks, the stop, or the report when there is none, lists
what the user does by hand in the dashboard, per article, and no article is published while its images or
metadata are missing.
