# Screenshots

An image costs a reader nothing to skip and costs every later release a re-capture, so each
one has to earn that.

## When an image belongs

- Once at the top of a `reference`, showing the finished result in its most common setup.
- At a step whose target is small, hidden in a menu or a drawer, or easy to confuse with the
  control beside it.
- Where the result of a setting is visual and hard to say in words: a layout, an effect, the
  difference between two presets.
- At the end of a `guide`, showing what the reader now has.

Never an image of text the article can hold, of code, or of a step a label already makes
clear. The clearest help centers use few images. A product with screens whose help center shows
none of them leaves a reader unsure they opened the right one.

## What an image shows

- Demo content only: the product's demo account or seeded data. Never a real customer, order,
  or account. Hide anything personal with `hide`. Where the page cannot be styled, such as a
  name inside an admin's cross-origin frame, `redact` blurs that box past reading.
- The product as a new user gets it: a workspace made the way the product makes one, with its
  default settings, colors, fonts and templates. Change a setting only in the image that shows
  that setting, and set it back for the next. A custom palette or font carried through every
  image makes the docs show a different product from the one the reader opens.
- Nothing temporary: a launch offer, a discount button, a promotion banner or a notice the
  release will drop is hidden with `hide`, and `run.md` lists each one with its selector so
  every retake hides it too.
- Nothing that floats over the page from outside the product: a chat button, a cookie banner,
  a sticky header caught halfway down the page. Hide each with `hide` and list it in `run.md`
  the same way.
- A plain background behind anything that opens over the page, such as a picker, a menu or a
  popover: open it over a plain section, never over a photo or a busy section, where its edges
  get lost.
- Realistic content: the demo data the product ships with, the way a user would fill it. A
  placeholder image, lorem text, or sample content that reads like a test ("Heading",
  "Product 1") is a defect to reshoot. When the demo itself holds it, list it under **Findings
  for the product** and pick a part of the demo that does not. Where a grid or a gallery fills
  the image, it opens on the strongest photo the demo has.
- The image agrees with the text beside it. When it shows one button and the text says two, or
  a heading about spices over a photo of coffee, pick another example or say what it shows.
  A mismatch in demo content is a finding for the product, not something to explain away.
- Frame by what the reader needs to recognize, never by the element alone. No browser chrome,
  no cursor, no scrollbar edge. See **Framing** below.
- A shot of a whole section or component, such as a page header, has the same space on all four
  sides. Crop to the section's own box and set `balance`, which measures the space between the
  content and the side edges and gives the top and the bottom the same. Most sections pad their
  sides more than their top and bottom, so without it the content looks jammed against the
  edges.
- Every image is 2x, so it stays sharp on a retina laptop and a phone: a 1440 by 900 page
  gives a 2880 by 1800 image. The help center shows it at half its pixel width. A 1x image is a
  defect, not a draft. Add a mobile image (390 by 844, also 2x) only where the mobile behavior
  differs and the article says so.
- The product as it ships. Labels and help text in an editor shot come from the build the docs
  describe, so shoot the editor once that build is live, and retake every shot whose labels a
  release changed.
- Light color scheme and reduced motion, which the runner sets, so entrance animations are
  finished when the shot is taken. A shot of an effect that is motion itself, such as a marquee
  or text lit by scrolling, sets `motion: true`, or reduced motion shows it broken or static.
- A part whose look depends on a script, such as a marquee, a carousel, or an animated counter,
  is shot only in the state the script makes visible: `waitFor` on an element or class the
  script adds, or a `wait` action. Open the image and check for that state before keeping it.
  A static or half-initialised capture is a failed shot.
- Every image on the page loaded. A page that loads images as they scroll into view is scrolled
  once and given a moment before the shot. A grey placeholder or a half-faded photo is a failed
  shot.

## Before an image is kept

Open each image at the size the reader gets it, and once more at 358 px wide, the width of a
phone. Retake it when it shows any of these:

- Uneven space around the subject, or the subject pressed against an edge. Anything on a page,
  such as a gallery, a carousel, a card or a section, keeps at least 32 CSS px of the page's
  own background on every side. A slide, an arrow, a dot or a thumbnail flush with the border
  reads as cut off, even when the rest of the image is right. Shoot it with `even: 32` (or
  `--even 32` with `--crop`), which finds the content inside the box and fails the shot when
  the box cuts it, instead of a box chosen by eye. Images of one kind across an article, or
  across a help center, carry the same room.
- An edge of something outside the subject: a neighboring panel's border, a scrollbar, a strip
  of the admin's menu.
- A word or a line cut through at the top or the left.
- Text too small to read at that size. Crop closer, or shoot from a narrower viewport.

These hold for a product image on a marketing page or in a changelog as much as in an article.
A screen that still looks crowded after the crop is shot as its one panel, with `target`.

## Two paths

Who draws the annotations decides how an image is shot.

- **The help center draws them.** Some platforms, Poise among them, draw marks over a clean
  image in percent of the image, so they scale with it. The platform file lists its marks and
  how to place them. The shot is a clean image: the runner only blurs what must not be shown
  (names, emails, addresses, order numbers, tokens) with `redact` or hides it with `hide`, and
  draws nothing else. Set `"annotations": "platform"` at the top of `shots.json`, and the
  runner refuses a pixel annotation by mistake. Give the shot `boxes`, each target you will
  mark by name, and the runner writes `media/<shot>.json` beside the image with each box in
  percent of the finished image, after the crop and the balance, grown by the same room a
  drawn spotlight gets (`pad`, 24 CSS px), because the help center draws a mark exactly on the
  numbers it gets and a box without room runs the outline along the part's edges. Write the
  article's marks from those numbers, never by eye.
- **The image carries them.** Everywhere else, a docs folder included, the runner draws them
  into the pixels. **Annotations in the image** below says which to draw.

A shot that comes back as a sign-in or password page needs the user's session: read
[signed-in.md](signed-in.md). The format of `shots.json` is in [shot-list.md](shot-list.md).

## Framing

A reader matches the image against the screen in front of them, so the image keeps enough of
the screen around its subject to be found there. Pick the frame by what the image is for:

| The image answers | Frame | Example |
| --- | --- | --- |
| Where is it? The reader must also see how the screen is reached: the first image of a screen in an article, a control in a toolbar or a rail, a page in an app's navigation | The whole screen, with the app's navigation and its panels | The app's sidebar and the Reports toolbar in a getting-started guide |
| Where is it? The steps already bring the reader to the screen, and the image shows a setting on it | The panel that holds the setting and a strip of what sits next to it, such as a settings sidebar with the edge of its preview | A setting inside an open Export settings panel |
| What does this part look like? A small part of a page | The part and its surroundings: the column, the row, or the header it belongs to. Cut away only what says nothing about it | A chart's legend with the chart and its title around it |
| What does this section or component look like? | The section's own box with `balance` | A dashboard card, a page header |

A setting's image also shows what the setting changes. In an editor with a live preview, open
the preview on the page where the setting acts, open the drawer or panel it changes if the
preview allows it, and frame the whole screen with two bright areas: `spotlight` on the
setting in the sidebar and `spotlights` (`--spotlight-also` for a capture) on the part of the
preview it changes; where the help center draws the marks, the two bright areas its platform
file names. Never an outline on the dimmed part: a red frame in the dark reads as a
mistake. Where two bright areas would cover most of the screen, drop the dim and use an outline
with an arrow instead. When the effect cannot be on the same screen,
because it shows on another page or only after an interaction the preview does not allow,
follow the setting's image with a second image of the result on the page where it shows.

A group of settings or one button the steps already lead to reads better as its panel alone
than as a full screen, where it shrinks to a few pixels at the size the help center shows it.
Shoot the panel with `target`, plus `pad` worth of what surrounds it, and where the platform
frames images, give it the larger frame (Poise: `frame="on"`) and a `width` that shows it near
its real size. Keep the full screen for the first image of a screen and for a setting whose
effect shows in the preview beside it.

Most images in an article are crops: the panel, the menu or the part of the screen the step
works in. The whole screen is for the first image of a screen and for a setting whose effect
shows beside it. Before keeping a full-screen image, ask what the reader would lose if it were
cut to the half that matters; when the answer is nothing, crop it.

A dialog, a modal or a sheet that dims the page behind it is the whole screen, or a crop with
at least 48 CSS px of the dimmed page on every side. A crop at the dialog's own edge shows the
dim page only in its rounded corners, which reads as a rendering fault.

A crop to the element alone, such as a 100 px strip of a header or one product card, fails the
first two: the reader cannot tell where it sits. A whole screen for a 30 px badge fails the
other way: the subject is lost at the size the help center shows it. When in doubt between
two frames, take the larger one and let the spotlight say where to look.

## Annotations in the image

An annotation tells the reader where to look, and one is usually enough. The steps already
give the path, so the image marks where that path ends: the setting, the button, the panel.
A result image carries none. Before keeping an image, look at it at the size the help center
shows it and ask whether the eye lands on the right place first. When the annotations compete
with each other or with the content, cut them down to the one that matters, or split the image.

One color for every mark, red unless the product's own docs use another (`highlightColor` in a
shot list, `--color` for a crop), flat markers and arrows with no border or shadow, and no text
drawn on the image beyond marker numbers.

| Annotation | Use it when | Not when |
| --- | --- | --- |
| None | The image shows a result: a screen as users see it, a layout, a chart. | |
| Spotlight (`spotlight`) | The image is large and the text is about one part of it: a settings group on a full screen, one card in a grid. Everything else is dimmed, and the part stays at full brightness in a rounded frame with room around it (`pad`, 24 CSS px by default). A list of selectors or boxes is joined into the one area that holds them, such as a menu panel and the toolbar it opens from; `spotlights` adds separate areas, for a setting and its effect. | The part is most of the image. |
| Outline (`highlight`, `highlights`) | The text names one or more areas, and similar ones sit next to them: a group of settings in a long panel, the two places a screen puts the same button. | The target is a small icon, which an outline hides. |
| Arrow (`arrows`) | The target is small or easy to miss: an icon, a toggle, a link in a toolbar, and nothing else isolates it. The arrow is straight, comes from empty space, and its point lands on the visible icon, not on the padded button around it. | The target is large enough to outline, or a spotlight already isolates it: an arrow into a spotlight that holds only its target says the same thing twice. |
| Numbered markers (`markers`) | One screen holds several places the reader acts on or the text names, in order. The numbers may simply show the order of actions on that screen, with no numbered list beside the image. When a table or a list beside it does describe the marked areas, its numbers match the markers one to one, 1 to n, with no row the image does not mark. Never use them to retrace the steps that led to the screen. | The path to the screen (Settings, then a group, then a setting): the steps already say it, and three markers on one image read as clutter. An overview of a whole screen: outline the one or two areas the text is about, or mark nothing. |

A marker sits beside its target (`left`, `right`, `top`, `bottom`) or on one of its corners
(`top-left`, `top-right`, `bottom-left`, `bottom-right`), in empty space. It never covers the
target or its neighbors, and two markers never touch. When the targets are too close for that,
use one marker on the group, or an outline, or no annotation.

Measure every box on the page as it is when the shot is taken, after the last change to the
DOM, such as hiding a badge or an overlay, and after entrance animations have finished. An icon
moves when a neighbor appears, and a block that rises into place on load sits 20 px lower while
it rises, so a box measured too early frames the spotlight off its part.

A spotlight's edge falls in the gap between two rows, never across a label or the next control.
In a tight panel, such as a settings sidebar, lower `pad` to 10 or 12 for that shot rather than
cut the row below in half.

Mark the control that changes what the reader sees. Before outlining a field, find in the code
which one the result reads: a product often keeps two similar strings, such as a button's
visible label and its label for screen readers, and outlining the wrong one sends the reader to
a change that shows nowhere.

Where the help center draws the marks, its platform file says which marks it has and when each
fits, and the rules above on measuring boxes and choosing the control hold for its boxes too.

## Motion and comparisons

- An effect that is motion itself, such as a marquee, a scroll-linked section or a hover state,
  is a short video: five to ten seconds, muted and looping, which the help center plays like a
  GIF where it can (Poise's `<Video>`), not a still of one frame. `record.mjs` records it headless, frame by frame at 2x,
  and joins the frames into an MP4 with ffmpeg:
  ```bash
  node <this skill's directory>/scripts/record.mjs <run>/record.json
  ```
  A recording scrolls between two page positions (`scroll: { from, to, seconds }`) or moves a
  pointer along a path of points or selectors (`pointer: { path, cursor: true }`, with a drawn
  arrow, because a headless page shows no pointer); `target` with `grow` crops to a section.
  The script's header lists every key. For a page only the user's browser reaches, record the
  tab with `bsk video start --quality clear` and `bsk video stop --out <file>.mp4`. It records
  at the Agent Window's size in CSS pixels, not at 2x, so prefer `record.mjs` with `session` set
  to the host of a saved `shoot.mjs --login` session wherever the page allows one.
- Two or more variants the reader compares, such as two presets or the desktop and the phone
  layout, sit side by side in one gallery where the platform has one (Poise's `<Gallery>`),
  each image titled by its variant, not in a stack of images the reader scrolls between.

## Alt text and placement

- Alt text says what the image shows, at most 155 characters _(lint)_: "Reports screen with the
  Export menu open and PDF selected". Never "Screenshot of"
  _(lint)_. When the image carries its annotation in its pixels, the alt text also says what it
  marks. When the help center draws the annotations, the alt text describes the picture and
  never the marks _(lint)_, which the reader meets on their own.
- An image follows the step or the sentence it illustrates: the step whose screen it shows,
  not a closing **Save** step after it. A step's image needs no introduction. Any other image
  is introduced by a full sentence.
- Write alt text and placement from the image itself. A shot plan or a capture log goes stale
  the moment a shot is retaken.
- Look at each image at the size the help center shows it, in the draft or the preview. An image stretched
  or squashed against its natural aspect ratio is a failed shot. Where the platform lets the
  article set an image's width or height, set one of them, never both.
- Placing an image is a fact check. When the image and the text disagree and the image is the
  product as it is, fix the text. A result image that repeats one the article already shows is
  left out.
- File names: `<slug>-<what>` in lowercase with hyphens, plus `-mobile` for a mobile shot. A
  re-capture keeps the name.
