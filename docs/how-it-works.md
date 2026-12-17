# How it works

## Repository layout

| Path | What it is |
| --- | --- |
| `AGENTS.md` | the rules: how the agent talks, decides, edits, verifies, and treats review comments. Loaded into every session. |
| `CLAUDE.md` | what to know before editing this repository. |
| `INSTALL.md` | the setup an agent follows on a new machine. |
| `skills/` | one directory per skill, each with a `SKILL.md`. |
| `agents/` | subagent definitions. `oneshot-worker` writes one task of a plan, `oneshot-reviewer` reviews the finished change, and `oneshot-qa` runs the test plan as a user would. |
| `mods/` | Claude Code mods, one folder per mod. `weekly-pace` shows the weekly usage limit under the prompt against how much today can spend, and warns when the five-hour window nears its limit. |
| `bin/build.mjs`, `build/` | the build. It has no dependencies. |
| `bin/ui.mjs`, `bin/oner.mjs`, `ui/`, `panel/` | Projects, workspace access, personal skills and settings. The local server serves packaged assets and handles scoped reads, edits and synchronization. |
| `bin/status.mjs` | what is configured, installed, and available on this machine. |
| `bin/update-check.mjs`, `bin/session-start.mjs` | session-start hooks: the update check, and the context for agents whose hooks take JSON. |
| `bin/devservers.mjs` | the dev server reaper. Agent hooks run it to stop dev servers in linked worktrees that sat idle, sooner under memory pressure, and agents run its `gate` before a server or a heavy check. |
| `targets/` | for each agent, the hooks and settings keys the build owns there. |
| `~/.oner/config.json` | personal settings. `config.schema.json` in the checkout describes every key, and a missing config means the defaults. |
| `~/.oner/workspace/` | project state shared by worktrees, local run history, the private team clone, and pending changes. |
| `local/` | personal additions, ignored by git, including `local/ports.md`, the machine's dev port registry. |

## The build

`node bin/build.mjs` renders `skills/`, `agents/`, `AGENTS.md`, and `local/` into every agent
turned on in `config.json`, and merges the build's own keys into each agent's settings. The build
points `CLAUDE_CODE_PLUGIN_DIRS` at `mods/`, so a new Claude Code session loads the mods from the
checkout.

Paths in the sources are written as `{{skills_dir}}`, `{{agents_dir}}`, and `{{repo_dir}}`, and
each agent's copy gets its own paths. `{{reply_language}}` comes from `config.json`, and so do
`{{effort_build}}` and `{{effort_review}}`, the reasoning effort `oneshot-worker` and
`oneshot-reviewer` run at in Claude Code and Codex, whatever level the session started with.

Each agent's directory holds `.agent-config-manifest.json`, which lists every file the build wrote
there and every hook or settings key it owns. The build deletes only files on that list, so your
own skills and anything the agent puts there stay. `enabled: false` for an agent removes what the
build put there, and a new `dir` moves it. The build also links `~/.local/bin/oner` to
`bin/oner.mjs`, which opens the panel. It replaces only a link whose target no longer exists, and
leaves anything else at that path alone. The private build record remembers which directories the
checkout installed into for each home directory, and which agents the last build skipped, so the
hooks retry a skipped agent and report it until it installs. A worktree of this repository has no
such file, so it never rebuilds over the main checkout's install.

The Cursor CLI reads no user-level rules file, so its `sessionStart` hook passes the rules in as
context. Past Cursor's 10,000-character limit, it passes a pointer to them instead. OpenCode and
Grok Build read `~/.claude/skills` on their own. While Claude Code is on, they get no copy of
their own, because a second copy would list every skill twice.

## Skill frontmatter

`allowed-tools`, `argument-hint`, and `disable-model-invocation` are Claude Code keys. Codex and
Cursor read only `name` and `description`, so every `description` says both what the skill does
and when to use it. Codex also ignores `disable-model-invocation`. The skills that run only when you
start them (`deslop`, `external-review`, `improve-code`, `improve-ui`) therefore carry an
`agents/openai.yaml` with `allow_implicit_invocation: false`, which keeps a skill off the model's
list in Codex.

Claude Code expands dynamic context (`` !`command` `` in a skill's body) and `$ARGUMENTS`. The
build keeps that syntax for Claude Code and renders explicit commands and arguments for the other
agents. Agents that share Claude Code's copy follow the fallback described in `AGENTS.md`. A
dynamic-context command that exits non-zero aborts the skill in Claude Code, so each one ends in a
fallback.

## Questions to the user

Agents use the [session reference](../targets/references/index.md) for the actual client when
asking questions. Without a suitable tool, they send numbered questions in chat and resume
after the answer. Skills meant to work in every agent, such as `dev-tidy` and `worktree`, ask
no questions.

## External review

Turning a review provider on is consent to send it sanitized code from any repository, for every
review round. By default, the external script tries every enabled provider with an installed CLI.
`oneshot` can [reuse a report or defer a verified match](../skills/oneshot/references/review-coverage.md).
The build writes the providers into each agent's instructions and adds them to Codex's
`auto_review.extra_policy` while keeping the policy that was already there.

Reviewers receive a separate repository with sanitized versions of the baseline, HEAD, and the
current files. The copy has no original git objects, commit messages, remotes, or hooks.
Environment files, common credential files, keys, certificates, dumps, and ignored files are left
out of every version. Symlinks and submodules are left out too, while regular committed files stay.
The script lists every exclusion on stderr. This controls which files reviewers get, and each
provider's instructions require its reads to stay inside the copy. Codex commands run with
network access and approvals disabled, and can write only inside a dedicated snapshot copy.
Reports stay after the copy is removed.

Use `ext-review.sh --ask question.md` to consult the enabled providers using the same snapshot
boundary and report format. Consultations also run on a clean tree.

## Moving from the older setup

An older setup linked each agent's directories into a checkout at `~/.agents`. The first build
replaces each link with real files and keeps what `settings.json` held. Once it has run, remove
`~/.agents`, because several agents read `~/.agents/skills` on their own and would list every
skill twice.

## Supported agents

| Agent | Skills | Rules | Subagents | Hooks |
| --- | --- | --- | --- | --- |
| Claude Code | `~/.claude/skills` | `~/.claude/CLAUDE.md` | `agents/*.md` | merged into `settings.json` |
| Codex | `~/.codex/skills` | `~/.codex/AGENTS.md` | `agents/*.toml` | merged into `hooks.json`, trusted once with `/hooks` |
| Cursor | `~/.cursor/skills` | passed in by the `sessionStart` hook | `agents/*.md` | merged into `hooks.json` |
| Gemini CLI | `~/.gemini/skills` | `~/.gemini/GEMINI.md` | `agents/*.md` | merged into `settings.json` |
| Antigravity | `~/.gemini/config/skills` | `~/.gemini/config/rules/oner-*.md` | `agents/*.md` | merged into `hooks.json` |
| GitHub Copilot CLI | `~/.copilot/skills` | `~/.copilot/copilot-instructions.md` | `agents/*.agent.md` | none |
| OpenCode | the Claude Code copy while that target is on | `~/.config/opencode/AGENTS.md` | `agents/*.md` | none |
| Grok Build | the Claude Code copy while that target is on | `~/.grok/AGENTS.md` | none | `hooks/agent-config.json` |
| Amp | `~/.config/amp/skills` | `~/.config/amp/AGENTS.md` | none | plugins in `~/.config/amp/plugins` |

An agent is on by default when its directory exists. Antigravity keeps its files inside
`~/.gemini`, so that folder turns the Gemini CLI on only when the Gemini CLI itself left something there. The hook
that keeps an unattended `/oneshot` run going works in Claude Code and Codex. The Gemini CLI,
Copilot, OpenCode, and Grok targets follow each tool's documentation and have not been run against
the tool itself. For Antigravity, `agy plugin validate` accepts the rendered skills, rules,
subagents, and hook, and no session has run with them yet.

### Amp

Amp reads `~/.config/amp/skills` before `~/.claude/skills`, so its own copy masks the Claude
Code one and every skill is listed once. The `oner` plugin runs the session-start context on
each thread's first turn, and with `guard` on, the `oner-guard` plugin refuses the same
commands the Claude Code hook does. Both load in the Amp CLI and in threads on a runner on
this computer. Threads in an orb run elsewhere and get none of these files.

### Antigravity

The app, the CLI (`agy`), and the IDE share `~/.gemini/config`. Antigravity cuts a rules file at
24,000 bytes without a word, so the build writes the rules in parts that fit.

- The CLI also reads `~/.gemini/GEMINI.md` and `~/.gemini/skills`. With the Gemini CLI on too, it
  loads the rules twice, so turn off the one you do not use.
- T3 Code runs Antigravity on a profile of its own, under
  `~/.t3/userdata/providers/antigravity/`, and does not read `~/.gemini/config`. Set
  `targets.antigravity.dir` to the `config` folder of that profile to install there instead.
- `attribution`, `telemetry`, `autoCompact`, `browser`, and `guard` do not reach Antigravity, and
  the panel does not count its sessions. Telemetry is a switch in its own `/config`, saved with the
  account.

## Evals

`evals/` holds cases that check what the agent decides with these skills: which flow a request
starts, what the gate asks, what a fix leaves alone, what a report claims. They run through
Claude Code's `claude plugin eval` on this checkout, so a skill edit is measured before it
ships. [evals/README.md](../evals/README.md) has the format.

```
node bin/eval.mjs --case 'route-*'
```

