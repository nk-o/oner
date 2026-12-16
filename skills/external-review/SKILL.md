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

stdout carries the paths and nothing else. Read every file it names, in full.

The consent in `config.json` does not override the host's approval policy. On an automatic
denial, report the exact reason and obtain the missing consent or use a materially safer
alternative. Do not repeat the same denied action through another command.

Options: `--provider cursor|grok|codex|claude|antigravity|all` to pick voices, `--base <ref>` to review against something
other than `origin/HEAD`, `--model <slug>` for the Cursor voice.

`--base` is how you scope a later round: pass the sha HEAD was at before the fixes and every
voice reviews the fix commits alone.

To ask the reviewers a question instead of for a review, or to learn how one of them runs, read
[the reviewers](references/reviewers.md).

## While it runs

Each provider reads its own sanitized copy of the repository. The script lists every file it
left out on stderr: put that list in your report, because no external voice reviewed those. A
change confined to agent runtime directories or MCP configuration needs the in-session review.

A review takes minutes, longer than a foreground command may. Start it in the background and do
the next thing. Each voice has a deadline, 20 minutes for Grok and 15 for the others unless
`externalReview.<voice>.timeoutMinutes` in `config.json` sets another. At the deadline the
script stops that voice, keeps what it wrote, and lists it as `timeout`. It exits once every
voice has finished or been stopped.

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

Merge the voices before resolving, into one numbered sequence. The same defect from two voices
is one entry, marked as raised by both. A finding unique to one voice stays, and a duplicated
one is not promoted: both get verdicted against the code.

## When a provider is missing

The script names the CLI and how to add it, then runs whatever is left. Put that message in your
report, because installing it is a one-time fix only the user can make.

A voice out of its usage limit is reported as `limit` and skipped, not counted as a failure.
