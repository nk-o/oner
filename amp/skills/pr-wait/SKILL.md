---
name: pr-wait
description: >-
  Watches a pull request through CI and review and handles failures or feedback. Use after opening
  a PR, when asked to watch or babysit one, on a watcher event, or when verifying readiness. For one pass over feedback, use `resolve-review`.
argument-hint: "[pull request number or URL]"
---

# Watch a pull request

Pick one watcher from the tools available in this session. Handle existing failures and
feedback before waiting.

- First choice: after each push, `create_github_subscription` (through `tool_search` and
  `code_exec`) with `filter_kind: "ci"`, the repository, the pushed `commit_sha`, its `branch`
  and `automatic: true`, and once per pull request one with `filter_kind: "pr-comments"` and
  `pr_number`. End the turn; each result arrives as a message. Subscribe again after a rerun.
  Apply the rules below on each event.
- When a subscription cannot be created, such as when the Amp GitHub app is not on the
  repository, run `<this skill's directory>/pr-wait.mjs <pr>` in the foreground with the
  host's longest timeout. Restart after a push, after
  acting on exit 1, or after a resume. An existing process with the lock already owns that watch.
  Use `resolve-review` to collect and rule on any existing GitHub feedback before starting the script.

The script's header defines its exit codes. For a PR with existing feedback, use the [event rules](references/events.md)
before waiting. On an event, act on the latest head. When a result needs action, use the
same rules. If it needs no action and the PR is still pending, keep its watch active.

## Ready

Confirm the current head has passing gating checks, completed applicable bot reviews, no
thread awaiting your answer, and no conflict. Check for required reviews before merging.
Identify pre-merge gates from the repository's release policy and the base branch's
required checks. Honor branch-required checks in all cases. Require `green-repo`
on the current head when no PR CI applies or the repository uses a local gate in
its place. With no required checks and no local-only policy, use the applicable CI
checks from all providers, accounting for workflow triggers and filters. Apply the
bot rules separately. A preview deployment gates readiness only when the branch,
repository policy, or user explicitly requires it.

Name the check or review that blocks readiness. On GitHub, a combined commit status
of `pending` with `statuses: []` means no commit statuses were reported. Use named
checks and explicit requirements to determine what is pending.

Stop watching when the PR is ready and hand it back: report the PR, the verified head, and any
blocker. Merging and deploying belong to the project's Ship setting in Amp, not to this skill.
