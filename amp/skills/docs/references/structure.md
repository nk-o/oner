# Structure

A reader opens the sidebar with one question and asks which entry is theirs. The tree is judged
by how fast they find it, never by how completely it mirrors the product.

## Reader questions

The tree, the articles, and the checks all start from one table in `run.md`:

```
## Reader questions
| Question | Article | First pick | Search |
| --- | --- | --- | --- |
| how much does it cost | plans | plans | 1 |
```

Write each question the way a person types it, "how much does it cost" and not "pricing tiers".
Take them from the support inbox, where the platform file names one, then from the steps of a
first use, the product's own site and pricing page, and the messages it shows when something
fails. One article answers the three to five ways people ask about its subject. A full build
needs at least two per collection. **Article** names the article that answers the question, and the checks below and in
step 7 of `SKILL.md` fill the last two columns.

## One owner for each fact

- Each inventory item has one article that owns it and states its label, default, and range.
  Other articles link there. When two articles describe one setting, the next release corrects
  one of them, and neither a reader nor an agent can tell which is right.
- An article exists because readers ask its question. A settings screen is not a question: the
  settings of a feature are a table in that feature's article, beside the task that uses them.
  A settings article of its own holds only what belongs to no single feature.
- A family of like parts, such as field types, blocks, or integrations, has one article for what
  they all share. A part gets its own article when readers look it up by name and it has more to
  say than a few settings, and that article holds only what differs. Otherwise it is a `##` or a
  row in the family's article.
- A symptom with one feature behind it is the last `##` of that feature's article. The
  Troubleshooting collection holds symptoms whose cause could be anywhere.

## Collections

- Order them as a new user meets them: the first result, the everyday jobs, the account and
  billing, then problems and contact. Name each after what the reader wants to get done or a
  noun they already use, never after an admin screen or an article type ("How-to guides").
- Good product docs run eight to 14 in a section and 60 to 85 rows. Fewer is better only while a
  name still says what is inside, so never join two collections to reach a number: a feature
  people know by name, with a workflow of its own, keeps its collection even with three articles.
  A collection of one article joins its neighbor.
- A name is one or two words, and a list of two nouns only when neither covers the other.
- A family's articles go into a subcollection. Most sites keep it closed until the reader opens
  it, so thirty field types cost the sidebar a few rows. What most readers need stays out of it.
- A section, or a tab where the platform calls it that, separates readers, not topics:
  developers, the customers of the user, people still on an old version. The release feed is
  a section of its own.

## Sidebar labels

- One or two words, three when two would mislead, a, an and the aside. On Mintlify, Vercel, Amp,
  Linear and six more docs sites, 82 percent of the labels have one or two. The article's title
  stays as long as it needs to be, and `nav_title` carries the label.
- The noun for the feature, never a list of what the page holds: "Pagination", not "Load More and
  pages". The collection above it supplies the context, and the title and the search carry the
  rest of the words.
- A label never repeats its collection: under **Proofing**, "Settings" and "Invite clients". An
  article that would carry the collection's own name is labeled "Overview".
- Neighbors share one form, all verbs or all nouns, where their types allow it.

## The front page

It shows the same collections in the same order, under the same names. A list of popular
articles holds at most six, the ones the most reader questions lead to. A collection's own page
says in one or two paragraphs what it covers and who needs it. Where the platform lists the
articles on that page itself, as Poise does, the text adds no cards or links to them.

## Check the tree

Write the planned tree, the articles that stay included, into `tree.json`:

```json
{ "sections": [{ "name": "Docs", "collections": [{
  "name": "Reports",
  "articles": [{ "slug": "export-reports", "title": "Export a report", "nav_title": "Export" }],
  "collections": [{ "name": "Chart types", "articles": [] }]
}] }] }
```

1. `node <this skill's directory>/scripts/sidebar.mjs <run>/tree.json` prints the sidebar as a
   reader first sees it, and a line per finding. Fix each finding, or write in `run.md` why this
   tree needs it.
2. Give a subagent the printed sidebar and the questions, nothing else, and ask which entry it
   would open first for each. When it picks a closed subcollection, show it the labels inside and
   ask again. Write its answers into **First pick**. A wrong pick means a label
   or a collection in the reader's way: rename or move it, and ask a new subagent.
3. For a whole section redone, give two subagents the article list with each article's headings,
   the questions, and these rules, but not your tree, and have each design the sidebar. Where
   both differ from you in the same way, change the tree or write in `run.md` why not.

Done when every question's first pick is its article or `run.md` says why the pick also answers
it, and the script prints no finding `run.md` does not explain.
