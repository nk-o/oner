# Demo content for screenshots

Screenshots are retaken with every release. When each retake picks new pictures, the help
center looks different from article to article and from year to year. A product that shows
user photos or products in its screenshots keeps one fixed demo set, written down in the
product's own repository, and every shot uses it.

## Where it lives

In the product's private repository, beside its help-center skill (for example
`.claude/skills/help-center/demo/`), never in a public repository and never in the run folder:

- a manifest (`photos.json` or the product's equivalent): every item with its source id and page,
  the author and their page, a download URL, a title, alt text, its set, and the order a new
  gallery picks them in. The manifest is the only copy of which collection uses which set;
  prose and tables point to it instead of repeating it;
- a seed command that imports the manifest into the local product, safe to rerun, marking
  everything it creates so it can update and remove its own items;
- a contact-sheet command, to review a set before and after a change.

The files themselves are downloaded at seed time into a temp folder, never committed.

## Sets

Split the photos into four to six sets by mood (for example minimal still life, people, events,
nature, architecture) and give each help-center collection one set, so a section is recognisable
and its images are calm. Within a set: one palette, mixed portrait, landscape and square shapes so
every layout fills, and the strongest twelve first. Reject anything busy, dark, low quality, with
text, logos, brands or recognisable private people, and anything whose license does not allow use
in product screenshots (Unsplash+ is not free; the Unsplash License is). Credit each author where
the product shows a caption.

## Changing a set

1. Edit the manifest: replace the items, keep the set's mood and palette.
2. Run the contact sheet and look at the whole set at once.
3. Reseed the local product.
4. Retake the images of every collection that uses the set, as an **Update** run of the `docs`
   skill: the articles to touch are the collections the manifest maps to that set.

A new, renamed or removed collection changes the manifest's map in the same change that changes
the help center's structure.
