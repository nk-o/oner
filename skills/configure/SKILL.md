---
name: configure
description: >-
  Sets up, changes, and updates oner, the shared rules and skills installed into the user's
  coding agents. Use when the user asks to set up or reconfigure oner, to change the reply
  language, which agents get it, which external reviewers run, which executors `lead` uses,
  which skills are off, or the agent settings (Chrome access, attribution, telemetry, the command guard, auto-compact), to
  update it, or to open its settings page. Also when a session-start note says an update is available.
---

# Configure

The checkout is `{{repo_dir}}`. The settings normally live in `~/.oner/config.json`, which is
the user's own file and never committed. `config.schema.json` in the checkout lists every key,
its default, and what it does. A missing config means every default.

Start from the facts: `node {{repo_dir}}/bin/status.mjs` prints what is configured, what is
installed in each agent, which CLIs exist, and whether an update is waiting. Answer a question
about the current setup from it without changing anything.

## Change a setting

1. Change only the keys the request names in the config path printed by `bin/status.mjs`.
   Keep the `$schema` line and every
   other key as it is. Skill names in `skills.disabled` must match a directory under
   `{{repo_dir}}/skills/`.
2. Run `node {{repo_dir}}/bin/build.mjs`. It checks the file and refuses a wrong key or value with
   a message naming it. Fix the key and run it again. Its output lists what each agent gained or
   lost.
3. Report the change and what the build printed, in one or two lines.

When the whole setup is being redone, or the user asks to set oner up from scratch, follow
`{{repo_dir}}/INSTALL.md` from step 2.

## Personal repository

`local.repository` is an optional HTTPS or SSH Git URL. Its root supplies `local/`, including
`AGENTS.md`, `skills/` and other personal files. Use the machine's existing Git authentication
for a private repository. Never put credentials in the URL.

A normal build clones a missing checkout or downloads updates with a fast-forward. It can
connect an existing plain `local/` directory when overlapping files match, preserving files
that exist only locally. A different file at the same path stops the connection before writes.
Automatic builds use the files on disk and never contact the remote.

`node {{repo_dir}}/bin/local.mjs` downloads only personal files without rebuilding agents.
Dirty files are kept and stop this command. A normal build keeps using them and reports that
downloading was skipped. Diverged history, another origin or a detached HEAD stops the update.
The tool does not stash, reset, commit or push. Back up intentional edits with Git from `local/`.
Clearing the setting stops downloading without removing the checkout or installed personal skills.

## External review consent

Enabling a provider under `externalReview` is the user's consent to send it sanitized code from
any repository, for every round. Turn a provider on only when the user asks for it. Turning it
off revokes that consent. The build writes the enabled providers into each agent's instructions
and into Codex's `auto_review.extra_policy`. It preserves personal policy and does not replace
managed policy or grant filesystem or network permissions.

## Release

`oneshot.release` sets where an `oneshot` run ends: `pr` (the default) at a ready pull request,
or `production`, where a run also merges its own pull request and checks production when its
gate allows it, per **Release** in `{{skills_dir}}/oneshot/lanes/tail.md`. With `oneshot` enabled and
`production` selected, the build records consent in each agent's instructions and Codex's
`auto_review.extra_policy`. It covers merging a PR opened by a coding agent for the user's task
once required checks pass and review is resolved, and the existing deployment pipeline that merge triggers.
The host still enforces its own permission rules.

`orchestration.parallel` defaults to `auto`, which starts workers at normal memory pressure.
A positive integer also caps active workers across series. A `program.json` can cap its own
open stages with `parallel`.

## Executors

`executors.<provider>` (`claude`, `codex`, `grok`, `cursor`, `antigravity`) sets which providers run
delegated work: every subagent and worker, and each `lead` stage. Each takes `enabled` and a model per tier, `lead`, `build`, and `light`, as
`{ "model": "...", "effort": "..." }`. Claude and Codex are on by default, the others
off, and Cursor has no default models. Turn on only the providers the user pays for. The build
writes the enabled ones into `{{target_dir}}/oner/session/executors.md`. `light` stays read-only
whatever model it names. In Settings, open **Delegation** and expand an agent’s **Task defaults**.
To reserve Opus for planning, set Claude’s implementation model to `sonnet`. Reset restores
the built-in model and effort for that tier. Work preferences still take priority.

`executors.assign` sets preferences for new delegates and series stages. In Settings, use
**Who builds what**. In the file, an entry looks like
`{ "work": "Receipt layout", "executor": "codex", "model": "gpt-6.3-astra", "effort": "high" }`.
Omit either override to inherit it from the task's tier. Use the same model IDs and effort
levels as the provider's tiers. Cursor has no effort setting. Changing the provider in the
panel clears both overrides. Switching a provider on for delegation is separate from installing
its skills and enabling external review. A host must offer the requested combination. Report
any unsupported choice before starting. The user's current request wins.


## Review bots

`reviewBots` sets how `pr-wait` treats each bot that reviews pull requests on the repository's
side: `off`, `wait` (the default for `claude`), or `request`, which posts `@<bot> review` after
each push and so spends that bot's quota.

## Agent settings

These write into each agent's own settings files, so they hold in every host that runs those agents.
Model, effort, and permission mode are left to the host. Each takes effect in the next session.

- `browser.enabled` adds a rule to Claude Code, Codex, and Cursor to drive the user's Chrome
  through Tencent BrowserSkill. It needs the `bsk` CLI (`install.sh` from
  github.com/Tencent/BrowserSkill), its Chrome extension, and
  `bsk install-skill -H claude-code -H codex`, which Cursor also reads. Check it with
  `bsk doctor`.
- `attribution.enabled` (off by default) lets Claude Code and Cursor credit themselves in commits
  and pull requests.
- `telemetry.enabled` (on by default). Off sets `DISABLE_TELEMETRY` for Claude Code and
  `[analytics] enabled = false` in Codex's `config.toml`.
- `guard.enabled` (on by default) adds a hook, `bin/guard.mjs`, to Claude Code and Codex that
  refuses a force-push or delete of the default branch, a mirror push, and a recursive delete of
  `/`, the home directory, or a repository root. Everything else is the agent's call, and it
  never asks the user. In Codex the user trusts the hook once in `/hooks`.
- `autoCompact.tokens` sets Claude Code's `autoCompactWindow` and Codex's
  `model_auto_compact_token_limit`. Without it each agent keeps its own default.

## Update

A session-start note says when the remote has commits this checkout does not. Offer the update
in one line when the conversation reaches a pause, and never apply it unasked. When the user
agrees, or asks to update:

1. Show what changed with `git -C {{repo_dir}} log --oneline HEAD..@{upstream}`, in a few lines.
2. When `git -C {{repo_dir}} status --porcelain` prints anything, stop and say which files are
   changed. The user's own additions belong in `local/`, which git ignores.
3. Run `git -C {{repo_dir}} pull --ff-only`, then `node {{repo_dir}}/bin/build.mjs`, and report
   what the build printed.

## Open the settings page

Start `node {{repo_dir}}/bin/ui.mjs` in the background and give the user the `Settings:` address it
prints. It runs until that process stops, and a second start finds the running one. The page changes
the same `config.json` and rebuilds on save.

## What to tell the user after a change

- The rules and the language load when a session starts, so they take effect in the next
  session, not this one.
- Codex skips a new or changed hook until the user trusts it once with `/hooks` in Codex. The
  build says when that is needed.

While configuring, do not edit anything under `{{repo_dir}}` other than `config.json` and
`local/`, and nothing in the agents' own directories: the build owns what it wrote there and replaces it on the next run.
Personal rules go in `{{repo_dir}}/local/AGENTS.md` and personal skills in
`{{repo_dir}}/local/skills/<name>/`, both of which the build picks up.
