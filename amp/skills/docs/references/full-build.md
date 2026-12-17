# Full build

Docs for a whole product happen once, or when the old set is beyond updating. It runs the same
steps as one article, in four stages with three stops. `run.md` is the plan, and every stage
ticks it.

## 1. Inventory and structure

1. Run the inventory. List every part a user can reach: global settings by group, each screen
   or section, each component, each template or page type.
2. List the live tree. An article that already exists is updated, not duplicated.
3. Write the reader questions, then the structure that answers them, both as
   [structure.md](structure.md) says: `tree.json`, and in `run.md` each article's slug, type and
   title. The questions decide which articles exist.
4. Map every inventory item to the one article that owns it. An item no article owns goes into
   the article readers would look in, or is written down as left out on purpose, with the reason.
   It is not a reason for a new article. Each article's `product_refs` are the items it owns and
   the ones its steps change or its tables list.
5. Pass **Check the tree** in `structure.md`.

**Stop.** Show the sidebar as `sidebar.mjs` prints it, the articles as a table with the
questions each one answers, and the inventory items left out. Iterate until the user approves.
Write each change into `tree.json` and `run.md` before showing it again.

## 2. Pilot

Write two articles of different types end to end, screenshots and metadata included, through
steps 3 to 6 of `SKILL.md`. Pick the two that the most other articles will copy: usually one
`reference` and one `how-to`.

**Stop.** Show both, the lint output, and what the fresh reader found. What the user changes
here is a rule for all the rest: write it into `run.md` under `Rules from the pilot`, and into
the skill's references when it applies beyond this product.

## 3. Write the rest

Hand the articles to writer subagents on the strongest model, one batch per collection, as
[agents.md](agents.md) describes. Each brief holds the run folder's
path, the slugs of its batch, the rules from the pilot, and these steps: read `SKILL.md` steps
3 to 6 and the references they name, write each article into `articles/`, add its shots to
`shots-<collection>.json`, run lint, and return the slugs with their lint output. Batches write
different files, so they run at once. Shots run after all batches, one list at a time, because
they share the product's dev server: `shoot.mjs <run>/shots-<collection>.json --out <run>/media`
for each file.

Write a page for every collection into `collections/<slug>.md`, in the article Markdown, once
its articles exist, as **The front page** in [structure.md](structure.md#the-front-page) says.
Where the platform does not list the articles there itself, end the page with them, each with its
excerpt. The first collection's page also shows the product in one image, as the start of the
whole help center. Each has its own checklist line in `run.md`.

Read every returned article before you tick it as `checked`. Run the fresh readers in parallel,
one per article, as `agents.md` says: a large build is where skipping them costs most.
Nothing stops in this stage.

## 4. Publish

Create the collections the structure stop approved, then write every new article as a draft in
reading order, as the platform file describes under **Writing**: titles and slugs first, so
every link has a path, then the bodies, metadata and product references from the files the
scripts prepared, each write checked. These are mechanical lanes on the cheaper model. An
existing article the build updates is written after the stop, as `SKILL.md` step 7 says.
Then write each collection's page from `collections/<slug>.md`, its links filled with the paths
the drafts got.

**Stop.** Show the table of all articles with each new one's draft link and the manual steps
the platform file names. After the yes, write the updates and publish everything in reading
order (on Poise, `publish_articles` 50 at a time), and tick each as `published <id>`. Where
the merge of a pull request publishes, this stop is the pull request.

Then run the search step in `SKILL.md` step 7 on every reader question, and give a subagent the
questions, the site's search where a tool reaches it, and the published pages, with no code and
no product. It answers as the chat widget would. Each wrong or missing answer is an **Update** of
the article that owns it. The build is done when every question has the right answer, or the
report names what in the platform's search keeps its article out of reach.
