# Oneshot in Amp

## Checkout

A dispatcher worker's thread starts in the worktree its launch created, on the task's branch.
Work there: do not create another branch or worktree. With `.claude/worktree.json`, run
`{{skills_dir}}/worktree/wt.sh adopt` in it first. A standalone run follows the ordinary
route in `SKILL.md`; Amp's tools take a working directory, so a worktree made in the shell
works.

## Delegation

Follow the [session reference]({{target_dir}}/oner/session/amp.md). A plan task on this
session's model goes to `Task` with the brief opening with the body of the `oneshot-worker`
definition in `{{agents_dir}}/`, below its frontmatter. A task on another model goes to a
worker thread per **Workers** there. QA and review take the inline pass per
[read-only checks]({{target_dir}}/oner/session/checks.md).

## Background work

Watch a pull request per **Pull requests** in the session reference. A long command, such as
an external review, runs with the shell tool's longest timeout, and its status is read until
it ends, in the same turn.
