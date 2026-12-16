# The reviewers

## Consult on a question

To ask another provider to evaluate a design, decision, or finished result, write the question
in a file and run:

```
{{skills_dir}}/external-review/ext-review.sh --ask question.md
```

The question file is sent as written. Include only context covered by the user's consent,
and get permission before sending context outside that scope. Every enabled voice answers
the same question using a sanitized copy, even on a clean tree. Use this script for consultations. A
delegate or subagent on the actual checkout has access beyond the snapshot the consent covers.

Codex uses `codex exec` with writes confined to its disposable copy. The other voices receive the
question with their existing read-only setup. Deadlines, report paths, and exit codes work as
in review mode, with exit 3 reserved for reviews.

## Review an independent copy

Each provider is given the contract, the intent, and the scope. It reads a sanitized repository,
through its own harness, with its own tools. That is deliberate. Two agents that go looking
differently surface different defects, and pre-chewing the diff for both would flatten the one
thing worth paying for.

What the copy leaves out, and why, is in the header of [`snapshot.mjs`](../snapshot.mjs).

When a voice is stopped at its deadline, Grok and Antigravity keep the part they had written. Codex keeps its
transcript in `codex.log`.
Cursor and Claude print only when they
finish, so a stopped one leaves its header alone.

## How each reviewer runs

**Cursor** gets this repository's own contract from [`PROMPT.md`](../PROMPT.md), plus the base ref
and the three commands that bound the scope: the committed diff, the uncommitted tracked
changes, and the untracked files that neither of those reports. Those name the scope, not the
method. Its model defaults to `cursor-grok-4.6-low`. The CLI starts in `--mode ask`, which
runs read commands and refuses to write.

**Grok** gets the same contract through Grok Build with the configured model and effort,
defaulting to `grok-4.7` at `high`. Enable it under `externalReview.grok` in `config.json`.
It uses a temporary Grok home with the existing login, no vendor compatibility imports,
read tools only, and the `read-only` sandbox. It gets no shell, because Grok headless cancels
the whole run on the first command no allow rule covers. The script writes the committed,
staged, and working diffs and the untracked file list to files, and Grok reads those.
Its review is static, so execution-dependent claims remain unproven. A cancelled response
fails the review even when the CLI exits zero.

**Codex** runs `codex exec review`, its own built-in review, with its own method and its own scope
selection. It receives its own copy of the sanitized repository, with no custom review prompt.
Review runs read-only. Only a consultation can write inside its copy. Both disable network
access and approvals. Instructions limit reads to the snapshot. The CLI
ignores the user's Codex configuration and execution rules. It differs
in how it looks, not only in the model behind it. The script gives it `--base` when the branch is
ahead, `--uncommitted` when the tree is dirty, and both when both are true. Its model and
effort come from `config.json` and apply to this run only; the defaults are `gpt-6.2-sol` at
`medium`. `codex.md` names the configured model and holds the review. Codex prints its transcript
on stderr, which goes to `codex.log` and is deleted once the review succeeds. On a failure its last lines are
copied into `codex.md`, and on a timeout the log stays and `codex.md` names it.

**Claude** gets the same contract as Cursor through `claude -p`, with read tools and read-only
`git` commands allowed, every writing tool refused, and no settings file or hook loaded. Its model
defaults to `opus`.

**Antigravity** gets the same contract as Grok, with the diffs written to files, through `agy` in
headless mode. Its model defaults to `gemini-4-neon` at `high`, sent as `gemini-4-neon-high`, the
name `agy models` lists. Enable it under `externalReview.antigravity` in `config.json`. It
runs on its own copy and a temporary home with the existing login, so the user's rules, skills,
hooks, and settings stay out. Deny rules refuse every command, write, web page, and MCP tool, so
its review is static. A turn that ends in anything but
success fails the review. No review has run on a live model yet, so read its first report against
the diff before trusting it.

The independence is narrower than it reads. The build puts the same skills into `~/.codex`,
`~/.cursor`, `~/.gemini/config`, and `~/.claude`, so `prod-review` sits in every provider's own skill catalogue and
each of them may load it before it starts. Every run is scored against this repository's rubric whatever the
script hands over.

Keep `PROMPT.md` in step with [`prod-review`](../../prod-review/SKILL.md), which is where it came
from: its buckets, verdicts, report shape, and rules are steps 2, 4, 5 and **Rules** there and its
seams are in [the full method](../../prod-review/references/full-method.md), cut down for a reviewer that runs once and sees no other voice. Two reviewers scored
against two different rubrics cannot be compared.
