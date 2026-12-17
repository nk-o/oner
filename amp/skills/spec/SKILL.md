---
name: spec
description: >-
  Turns a settled feature discussion into a staged plan, plus a spec when the size warrants one.
  Use when the user asks for the spec or the plan, or after `brainstorm` when the work spans
  several stages. If material decisions are still open, run `brainstorm` first.
---

# Spec

Feature: the user's argument, else the feature settled in this thread.

When material decisions are still open, ask up to three, recommended option first; more than
three means `brainstorm` first. Write the files in English and the checkpoints in the user's
language.

## Where it goes

Is the spec worth reading after the branch merges?

- **No** (the default): `.amp/in/specs/NNN-slug/` in this checkout. Add `/.amp/in/` to the
  clone's `info/exclude` when it is missing, so it stays out of Git.
- **Yes**, when the user says it is for later or for the team: `specs/NNN-slug/`, committed with
  the feature.

NNN is the next free number across both places; the slug is a short kebab-case name.

## Depth

- **Plan only** (small work, one stage): only `plan.md`, opening with **Done when** (numbered
  acceptance criteria) and **Decisions** (one line each). One checkpoint.
- **Full** (several stages, or behavior that needs prose): `spec.md` and `plan.md`. A spec in
  `specs/` is always full.

## spec.md, then checkpoint

**Problem** in user terms; **Goals / Non-goals**; **Behavior**, edge cases included;
**Acceptance criteria**, numbered, each checkable by running the product or a test;
**Decisions**, each with its one-line reason.

Checkpoint in chat, not the file: what gets built in one or two sentences, the decisions, what
is not being done, and the acceptance criteria. Ask whether to approve or change something, and
write plan.md only after approval.

## plan.md, then checkpoint

- `Planned at. <sha>` under the title, the commit HEAD is at now.
- **Stages** in dependency order, each a list of `- [ ]` tasks. Each task names the files it
  writes and the command that proves it. Migrations, generated files, lockfiles, and shared
  config are tasks of their own.
- Each stage ends with **Verify**: exact commands, and what to open and click for UI.

Checkpoint: the stages as a numbered list, one line each with what proves it, and one line on
the riskiest stage. Then stop; the build runs under `done` when the user says to start.
