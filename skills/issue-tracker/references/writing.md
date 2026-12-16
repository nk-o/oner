# Writing to the tracker

## The lifecycle

For Oner apply only supported fields. Take the status for each moment from the table in the
[CLI guide]({{repo_dir}}/docs/projects-cli.md). It agrees with the Status column below, except
that work waiting on a decision or an action gets `Needs decision`.
Use an edit for the human assignee, checklist and status. Keep the pull request in the team
task until the verified result comment. Check existing comments before posting, since Oner
comments are append-only. Keep technical updates in the team task. For external trackers
follow their own workflow.

Before the first write, read the issue: its status, checklist, parent, attachments, and which
changes the tracker's automation makes on a branch, a pull request, or a merge. Leave a change
to the automation, then read the issue back and make the change yourself when it did not
happen. When work starts, keep the current status if the issue is already started, done, or
canceled. Rework after a review moves it from review back to started.

| Moment | Status | Write |
| --- | --- | --- |
| Work starts (in `oneshot`, once the gate is settled) | the first started status | none |
| A checklist item is done and verified | unchanged | tick it, and change no other text in the description |
| A pull request opens | review, when it closes the issue and the automation did not move it | the pull request as a link attachment when the tracker did not attach it |
| The work waits on a decision or an action from someone other than the user | unchanged | a comment of its own: who and what |
| The work that closes the issue merged or shipped, and is verified | done | the result |
| The work is dropped, or what the issue will get changes materially | the status it had before, when dropped | a comment of its own: what changed and why |

The result is the issue's one comment about the work, written once the work is verified, never
while it is in progress: no comment at the start, at a pull request, or at the end of a session
whose work is not done yet. An issue marked `part` moves to started like any other and stays
there, moved back when the automation took it further: the work ticks what it did, and writes
the result only when the issue's own outcome is verified. A question for the user is asked in
the chat, and only a `lead` owner issue also records it, per **Initiatives**.

## At the end of the session

Done when every in-scope issue was read back after the last write and its status is in the
report.

Every session that worked on an in-scope issue ends here, whether its work merged, waits at a
pull request, stopped, or was dropped.

1. **The issue.** Read it, apply the lifecycle row for where the work ended, and read it back.
   Work that waits at an open pull request, stopped, or is not yet verified writes no comment:
   what a later session needs stays in the run log and the pull request. A `lead` stage run
   skips this step, because its coordinator writes the owner issue per **Initiatives**.
2. **The parent.** After an issue closes, read its parent. Close it with a one-sentence
   result when every sub-issue is done or canceled and its description asks for nothing that
   none of them covered. Otherwise leave it open and name what is left in the run log. A parent
   that `lead`'s `tracker.json` names as an owner issue is `lead`'s to close. Go no higher
   than the parent. After a merge by hand, only the tracker's own automation closes the
   parent, such as Linear's parent auto-close in the team's workflow settings.
3. **Work found on the way.** Each follow-up the run log or the report names, such as a second
   change a user would notice or an unrelated problem, gets an issue. Search the home for it
   first, as in **Find the issue**. A match gets a related link and no comment. Otherwise
   create one in the home: a title, one to three sentences on what a user would notice, and a
   related link to the in-scope issue. Name each in the result when the session writes one.
   With no in-scope issue, this step is the whole procedure and the issue gets no link. With no
   home, the follow-up stays in the report.
4. **Related issues** from the start's search get a related link to the in-scope issue.

## Writing to the tracker

The person reading an issue wants its state in a glance, and every comment notifies them.

- Write in the language the user's rules set for tracker text, else the issue's own.
- The result is at most three plain sentences: what a user now gets, with a link to the pull
  request or the release, and each part of the description the work did not follow, and why.
  A decision or change comment says what it needs or what changed, and for whom.
- No commit, branch, path, code, check output, or log line in any comment. What a later agent
  needs stays in the run log and the pull request.
- One result per issue. Edit a result only when the tracker supports it. A decision or change
  comment stays a comment of its own, because it has to notify.

## The pull request

Keep native Oner references in the private run and team task. The following
references apply only to an external tracker. End the body with its closing keyword
(`Fixes ENG-123`, `Closes #42`). One that finishes only part of it, such as a spec, one stage,
or an issue marked `part`, carries a partial reference (`Part of ENG-123`, `Refs #42`). A
`lead` stage's pull request refers to its owner issue that way too, because the issue stays
open until production verifies its last stage.

## Initiatives

An initiative that `lead` runs keeps one issue per outcome a user gets, the owner issue, and
nothing finer, because the person reading the tracker plans by outcomes and every write
notifies them. The stages, their pull requests, checks, decisions, and resume points live in
the program folder.

- **The owner issue** follows the lifecycle, written by the coordinator alone: its status
  moves to started, with no comment, when its first stage starts, and to done with the result
  once production verified its last stage. Between them it gets a comment only for a decision
  the user must make (the question and its options) or a material change to what the issue
  will get. A restart reads the issue's comments first and writes only a missing one.
- **A stage writes no tracker record.** No sub-issue, label, or comment per stage, pull
  request, or step, and a stage run writes nothing to the tracker. A failed production check
  stays in the series log, and the owner issue stays open with no new comment unless the
  failure needs the user's decision.
- **Approvals never come from a comment.** Every comment an agent writes is authored as the
  owner's account, so a comment cannot tell the owner's answer from an agent's text. An answer,
  an approval, or a release authorization comes from the chat or the host's question tool.

## Audit on request

When the user asks to go through the tracker and close what is done:

1. List the open issues in the scope the user named, else in the home.
2. Check each one's goal and checklist against the default branch and its merged pull
   requests. The verdict is done (every acceptance criterion is in the code), partial, not
   started, or obsolete (the code or a later decision made it moot).
3. Close each done issue with one sentence naming where it shipped. A partial one gets its
   ticks and one comment naming what is left. A not-started one gets no write. Obsolete is a
   judgement, so list those for the user and change nothing.
4. Check each closed issue's parent per **At the end of the session**, except a parent the
   audit judged obsolete.

Done when every listed issue has a verdict and each one closed was read back closed. The
report gives the count per verdict with links, and the obsolete list as a question.
