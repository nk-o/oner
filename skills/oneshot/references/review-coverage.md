# Review coverage

Run `prod-review` on the round's scope. The first round covers the full change. On a
recheck, pass the named corrections and their expected results as intent, and only the
fix commits as the diff. Start the external script with its
default `all` unless the round can reuse a completed report or has a verified match to defer.
Take the enabled list and requested models and effort from the installed
`{{skills_dir}}/external-review/providers.env`. On the review lane pass **Base** to `--base`.
For later rounds use **Round 2 base** as the tail directs. Resolve the merge base to a commit
before launch. Keep HEAD, the index and the working tree unchanged until external-review prints
that the sanitized repository is ready.

If only part of the list needs a new external review, run those enabled reviewers in parallel
with `--provider <name>`. Pass the same pinned `--base <sha>` and intent to each command.
Before each named launch, including on resume or fallback, re-read `providers.env`. Use the
current settings. If a provider is no longer enabled, record that it was disabled and leave
it out of the launch.

## Defer one matching reviewer

Defer a reviewer only when all of these are true before launch:

- An independent reader runs the internal pass. An inline pass by the author cannot replace
  an external reader.
- Both passes use the same pinned base and head. Verify the sanitized snapshot's actual diff
  is covered by the internal assignment and has no local changes. A clean source `git status`
  alone is insufficient because the index can hide edits. Use the default `all` if scope is
  uncertain.
- Trusted host and provider metadata identify the planned internal and external review as
  the same provider, exact model version, and reasoning effort. A config label, a floating
  alias, the developer's model, or a model's own claim cannot establish what the reviewer uses.
- A comparison of completed past rounds for the same model, effort and review criteria
  on changes with comparable risks showed savings and no loss of confirmed findings. Link
  the evidence in **Review**. Use
  the same bar for the built-in Codex review as for a reviewer that reads `PROMPT.md`. If
  the external criteria cannot be established, run both passes.

Add the external assignment's criteria and pinned range to the full `prod-review` brief.
Keep the internal verification and tools available, and keep external findings out of the brief.

After the internal review returns, verify its actual model and effort and that its completed
verdict covers the whole external diff and criteria. Recheck the pinned range and actual scope.
If every check holds, record that the internal report covers the deferred reviewer,
with its model, scope and report reference. Otherwise launch the deferred reviewer alone.
An incomplete internal review stays incomplete even when the external fallback finishes.
If the input changed while reviewers ran, keep their reports with their original scope and
run the affected reviews for the new input before Resolve.

## Reuse a completed report in the same run

On resume, read the completed report already recorded for the round when its exact model
version, effort, review tool and settings, instructions, intent, scope and inputs still match.
The inputs include the files and any verification evidence the reviewer could see. If identity,
inputs or completion are uncertain, run that reviewer again. Keep committed and working-tree
Codex passes separate when checking what a report covered.

## Check the savings

In **Review**, record the scope and report for each pass. Record actual model, effort and
token usage when the host or CLI supplies them, and mark missing values as unknown.
For a deliberate replay, check the provider's session usage records when the report omits
token usage.
Use existing paired reports and recorded token usage where available. Compare several past
rounds for each candidate model. For each pair, compare the matching external review's confirmed
findings directly with the internal report. A finding repeated by a third reviewer still counts
as lost if the internal reviewer missed it. Measure the tokens spent on the matching external
report. A lost confirmed finding or missing evidence keeps that pass. Record the result before
using it to defer a reviewer.
