---
name: pr-wait
description: >-
  Watches a pull request through CI and review and handles failures or feedback. Use after opening
  a PR, when asked to watch or babysit one, on a watcher event, or when verifying readiness,
  merging, or checking the deployment. For one pass over feedback, use `resolve-review`.
argument-hint: "[pull request number or URL]"
---

# Watch a pull request

Pick one watcher from the tools available in this session. Handle existing failures and
feedback before waiting.

- In T3 Code, read [the PR watcher](references/t3-code.md).
- In Amp, read **Pull requests** in the [session reference]({{target_dir}}/oner/session/amp.md),
  then apply the rules below on each event.
- In Claude Code Desktop, read [Auto-fix](references/claude-desktop.md).
- With Claude Code's Monitor, read [the CLI watcher](references/claude-code.md).
- Otherwise, run `{{skills_dir}}/pr-wait/pr-wait.mjs <pr>` in the foreground with the
  host's longest timeout. Restart after a push, after
  acting on exit 1, or after a resume. An existing process with the lock already owns that watch.
  Use `resolve-review` to collect and rule on any existing GitHub feedback before starting the script.

The script's header defines its exit codes. The installed `bots.json` comes from
`reviewBots` in Oner's config. For a PR with existing feedback, use the [event rules](references/events.md)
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
bot rules separately. A preview deployment gates a merge only when the branch,
repository policy, or user explicitly requires it. Production deployment checks
belong to [Release](references/release.md).

Name the check or review that blocks readiness. On GitHub, a combined commit status
of `pending` with `statuses: []` means no commit statuses were reported. Use named
checks and explicit requirements to determine what is pending.

Stop watching when you hand the PR back. Report the PR, verified head, and any blocker.

For an authorized merge or post-merge verification, read [Release](references/release.md).
