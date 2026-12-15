# Oneshot in T3 Code

## Checkout

Create the branch with `git switch -c <slug>` in the thread's current checkout, including
when the thread is in the project root. A worktree
made in a shell does not bind to the thread. Adopt a checkout the client created when the
repository's worktree config requires it.

A series delegate given a client checkout runs `git fetch origin` and
`git switch -C <branch> origin/<base>` there before opening a new stage run. The provisional
stage branch can still point at an older base. Before launching a dependent stage,
check that the checkout T3 will copy contains every prerequisite merge. A current
remote-tracking ref alone does not update that checkout. The client owns cleanup
of its delegate's checkout and branch.

For a series launch, pass the launch action's attempt id as `delegate_task.clientRequestId`
and bind the returned task id to that attempt.

## Delegation

Follow the [session reference]({{target_dir}}/oner/session/t3-code.md). When sending a plan task,
review or QA pass with `delegate_task`, open its brief with the matching definition in `{{agents_dir}}/`
(`oneshot-worker`, `oneshot-reviewer`, or `oneshot-qa`).

## Background work

Follow the client's handoff for an external review or a series wait. If `t3_background_wait`
is available for its task ID, call it before ending the turn. For a delegate, follow the
result's `next` instruction. A PR wait uses the [PR watcher](../../pr-wait/references/t3-code.md).

## Captures

Use `--host t3` when `html_render` is available. Pass the file's text as `html` to `html_preview`,
then to `html_render` at the measured `contentHeight`. The preview's `missingImages` must be
empty. Put each recording in the reply as `![what it shows](<absolute path>)` on its own line.
