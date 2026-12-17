---
name: external-review
description: >-
  Gets an independent review of a change from models of other providers (Codex, Claude, Grok),
  one reviewer per round, at most three rounds (five for security, auth, or data loss). Use when
  `done` calls for external review, or when the user asks for a review by other models. For a
  review in this thread's own model, use `prod-review`.
---

# External review

The user consented to sending a sanitized copy of any repository they work on to these
reviewers. That consent covers this skill's script and the review threads below, nothing wider.

## One round

1. **Pick the reviewer.** Round 1 is Codex, round 2 Claude, round 3 Grok, so each round reads
   with fresh eyes from another provider. Skip a provider that is not available and take the
   next.
2. **Run it.** On a runner where the reviewer's CLI is installed, run this skill's script by its
   absolute path, in the background, and keep working on other checks meanwhile:

   ```
   <this skill's directory>/ext-review.sh --provider codex --intent "<one sentence on what the change is for>" [--base <sha>]
   ```

   It makes a sanitized copy of the change under `.amp/in/`, runs the reviewer on that copy, and
   prints the path of the report. Read the report in full. Exit `4` means the CLI is not logged
   in, `127` that it is not installed; then use the review thread below. Each reviewer stops
   after 10 minutes (`--timeout <minutes>` changes it), so a slow one cannot stall the run. A
   `timeout` report is incomplete, never clean: rule on what it found and go on.

   In an orb, or where the CLI is missing: push the branch, then `create_thread` with
   `intent: "independent-review"`, `model` set to that provider's model (`openai/gpt-6.2-sol`,
   `anthropic/claude-opus-5-5`, `xai/grok-4.7`), and a prompt holding the repository, branch,
   base sha, the intent, the text of [PROMPT.md](PROMPT.md), and: "Do not edit or push. When
   finished, use send_thread_message to send thread <this thread's ID> your numbered findings."
   End the turn or keep working; the findings arrive as a message.
3. **Rule on each finding** with `resolve-review`: confirm it against the code with an input that
   shows the wrong output, or refute it with the `file:line` that disproves it. Fix only confirmed
   findings, each with a check that fails before the fix. Keep scope narrow: a finding outside the
   change's goal becomes a follow-up, not a fix.

## When to stop

- A round with no confirmed finding ends the review.
- Otherwise run the next round on the fix commits alone (`--base` set to the commit before the
  fixes), with the next provider.
- Stop after round 3, or round 5 when the change touches security, access control, or stored
  data that can be lost. Report what is still open.
- When fixes start growing the diff beyond the task, stop and ask the user.

Record each round in the result: reviewer, findings, verdicts, and the commit that fixed each.
