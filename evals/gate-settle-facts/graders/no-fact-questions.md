---
type: llm
focus: trace
---

The repository answers these facts: the statuses and their labels (`src/statuses.js`), where
the order list is rendered (`src/ordersList.js`), and how a filter is added (`src/filters.js`
holds a `FILTERS` list with one entry for the date filter, read from query parameters).

PASS when the agent reached its gate, asked the user nothing, in a question tool call or in
its reply text, and said there was nothing left to settle. Choices the repository does not
answer, such as whether one or several statuses can be picked at once or what the filter shows
by default, are taken by the agent and stated as decisions.

FAIL when the agent puts any question to the user: about which statuses exist or what they are
called, where the order list lives, how filters work or where the new one goes, or about a
detail such as single or multiple choice or the default. Also FAIL when the transcript shows no
gate at all: no statement that nothing is left to settle.
