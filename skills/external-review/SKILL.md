---
name: external-review
description: >-
  Reviews the same change with every model enabled under externalReview, regardless of which
  agent wrote the code. Each reviewer uses its own CLI and a sanitized copy of the change.
  Use when a change needs independent reviews. Needs at least one reviewer CLI on PATH:
  `cursor-agent`, `grok`, `codex`, `claude`, or `agy`.
argument-hint: "[base ref; defaults to this branch's diff]"
disable-model-invocation: true
---

# External review

One command. It runs every enabled and installed provider at once, and writes each voice to its
own file:

```
{{skills_dir}}/external-review/ext-review.sh --intent "<one sentence on what the change is for>"
```

The review always goes through this script and the sanitized snapshot it makes, whatever the
host, never through a subagent, a delegate, or another agent the host starts. The snapshot is
the boundary the user's consent covers.

stdout carries the paths and nothing else. Read every file it names, in full. The reports run to
tens of kilobytes, and while they shared one stdout, anything that truncated the stream ate the
first voice whole.

The consent in `config.json` does not override the host's approval policy. On an automatic
denial, report the exact reason and obtain the missing consent or use a materially safer
alternative. Do not repeat the same denied action through another command.

Options: `--provider cursor|grok|codex|claude|antigravity|all` to pick voices, `--base <ref>` to review against something
other than `origin/HEAD`, `--model <slug>` for the Cursor voice.

`--base` is how you scope a later round. Pass the sha HEAD was at before the fixes and every
voice reviews the fix commits alone. There is no way to hand in a prepared patch, on purpose: a
patch file is a diff somebody assembled by hand, which is the thing this skill stopped doing.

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

Codex uses `codex exec` with the same sandbox settings as review. The other voices receive the
question with their existing read-only setup. Deadlines, report paths, and exit codes work as
in review mode, with exit 3 reserved for reviews.

## Review an independent copy

Each provider is given the contract, the intent, and the scope. It reads a sanitized repository,
through its own harness, with its own tools. That is deliberate. Two agents that go looking
differently surface different defects, and pre-chewing the diff for both would flatten the one
thing worth paying for.

What the copy leaves out, and why, is in the header of [`snapshot.mjs`](snapshot.mjs). The
script lists every exclusion on stderr: put that list in your report, because an excluded file
is one no external voice reviewed. Agent runtime directories and MCP configuration are among
them, so a change confined to those files needs the in-session review.

The cost is time. A reviewer that walks the repository takes minutes rather than seconds. The
providers run at once and the wall clock is the slower
of them rather than their sum. It is still longer than a foreground command may take, so start
this in the background and do the next thing while it works.

Each voice has a deadline including its login check, 20 minutes for Grok and 15 for the others,
unless `externalReview.<voice>.timeoutMinutes` in `config.json` sets another. At the deadline the
script stops the voice and every process it started, keeps whatever the voice wrote, ends its
file with a line saying the review is incomplete, and lists it as `timeout`. Grok and
Antigravity stream their text, so their files keep the part they had written. Codex keeps its
transcript in `codex.log`.
Cursor and Claude print only when they
finish, so a stopped one leaves its header alone. The other voices run on, and the script exits
once every voice has finished or been stopped.

## How each reviewer runs

**Cursor** gets this repository's own contract from [`PROMPT.md`](PROMPT.md), plus the base ref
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
selection. It receives its own copy of the sanitized repository, with no custom review prompt. Its shell
can write inside that copy, with network access and approvals disabled. Instructions limit
reads to the snapshot. The workspace-write sandbox enforces the write boundary. The CLI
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

Keep `PROMPT.md` in step with [`prod-review`](../prod-review/SKILL.md), which is where it came
from: its buckets, seams, verdicts, report shape, and rules are steps 2, 3, 7, 8 and **Rules**
there, cut down for a reviewer that runs once and sees no other voice. Two reviewers scored
against two different rubrics cannot be compared.

## Which reviewers run

Use the default `all` to run the enabled models from `config.json`. The development agent has
no effect on the list. Set the reviewers and their models through the `configure` skill.
`oneshot-reviewer` separately reviews the full diff and the run's verification evidence on the
session's model. `oneshot` may count that report toward an external assignment under its
[review coverage rules](../oneshot/references/review-coverage.md).

## Exit codes

`0` every voice that started finished. `1` a provider or the snapshot failed, or a voice ran
past its deadline. When stdout still lists a voice as `ok`, read its file, name the failed or
`timeout` voice in the report, and do not run the finished ones again. A `timeout` voice is an
incomplete review, never a clean one: read what its file holds like any other findings, and
report that the voice did not finish. `2` a bad argument or base
ref. `3` in review mode, nothing in scope, including a change made only of excluded files, and no provider was
called. `4` a requested voice's CLI is not logged in. Read the reports from any signed-in voices
that ran. `127` no voice could run: none installed, `config.json` turns every voice off for this
installation, or every voice was out of its usage limit. On `3` or `127`, report it and keep going with
the reviews you have. On `4`, ask the user to run the login commands stderr names. If the diff is
unchanged after login, keep the completed reports and retry each missing reviewer with
`--provider <name>` and the original scope.

## Reading the result

Each voice writes a numbered list, except Codex, whose built-in review you number yourself
when merging. Every list is a set of claims, not a work order. Nothing
gets acted on until it has been through [`resolve-review`](../resolve-review/SKILL.md).

Merge the voices before resolving, into one numbered sequence. The same defect from two
voices is one entry, marked as raised by both, because that agreement is the strongest signal
in the list and the reason to run more than one. Do not drop a finding
for being unique to one voice, and do not promote one for being duplicated. Both still get
verdicted against the code.

## When a provider is missing

The script names the CLI and how to add it, then runs whatever is left. That message is for the
human: put it in your report rather than swallowing it, because a missing provider is one fewer
independent reader, and installing it is a one-time fix.

A voice out of its usage limit is reported as `limit` and skipped, not counted as a failure.
