---
name: issue-tracker
description: >-
  Finds, creates, assigns and updates Oner tasks and issues in explicitly selected external
  trackers. Use before starting work, at a pull request, block, merge, release or change of
  plans, and when auditing completed issues.
---

# Issue tracker

**Issue trackers** in `AGENTS.md` gives the permission to write to the issues in scope, and to no
other. An issue is in scope when:

- the user named it, or the branch name carries its id;
- the pull request or the spec being built names it with a closing keyword or a partial
  reference;
- the search below finds that the task is what it asks for;
- this skill opens it for work found on the way, or an audit the user asked for lists it;
- it is an owner issue of a plan the user asked `lead` to write or run.

So are the parent of one of these, for closing, and a related link from one of them to any
other issue.

## The home

Use the tracker explicitly selected by the user, the linked task or this project's
instructions. An imported issue key, an old commit or an installed connector does not select
an external tracker. Never mirror updates or switch to Linear or another service on failure.

For native work, run `oner projects list` and match the exact repository and connected
workspace from [checkout context]({{skills_dir}}/oneshot/references/team.md#what-an-agent-reads).
Use the selected project id throughout. Ask if several match. Use Personal only for explicitly
personal work. With no home, leave the issue line at `none (no tracker home)`. Keep a known
but unavailable issue pending.

If `oner` is outside PATH, run `node {{repo_dir}}/bin/oner.mjs`.
For Oner read [the CLI guide]({{repo_dir}}/docs/projects-cli.md). Use `oner projects read --stdin`
with `reference` for `oner:<uuid>` or exact `id` for a displayed key. Keep the project
and UUID together in the run log. Refresh team data before deciding, include history before
creating, and read back each confirmed write. On pending, blocked or conflicting delivery,
keep the operation and report what remains unconfirmed. Never create a replacement.

## Find the issue before the work

Done when the run log's `Issue.` line names each issue the task belongs to, or reads
`none (searched: <terms>)` or `none (no tracker home)`.

First take the issues the task already names: the brief, the branch name, the pull request,
the spec. A stage of a series takes its series log's `Issue.` line, and a `lead` stage the
owner issue its brief names, and neither searches. Otherwise search the home's open issues,
started ones included, with two or three terms from the task, such as the feature's name, the
screen, or the error text, and read the description of each match that looks close.

- **The task is what the issue asks for**, all of it or a part. The issue is in scope: put it
  on the `Issue.` line, with `part` when the task covers only some of it. Several can be.
- **The issue is in progress elsewhere**: it has an open pull request, or an open `agent`
  sub-issue that an older version of `lead` created, from work other than this run and its
  series. Ask the user,
  before the work's first edit, whether to wait for that work, join it, or go on separately.
  Waiting is the recommendation, and a run that takes it ends `stopped: <issue> in progress
  in <link>`.
- **The issue is related but not the same**, such as a neighbouring screen or an older plan of
  the same area. Name it in the run log. At the end it gets a related link to the issue this
  work closes.
- **Nothing matches.** The work opens no issue for itself.

## Team tasks

Use [Team tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks) when a connected team
workspace is in scope. An explicit assignment request can create or reuse the issue for an
independently assignable outcome. Search open and closed issues and read the matching issue
before creating. Use its stable tracker ID to register the shared task. If the create response
is missing, read tracker history before retrying. Keep the human assignee, priority, workflow
status and links in the tracker. Use the existing tracker tools and read back changes. Keep
technical steps, the actual executor and the resume point in the team workspace.

## The lifecycle

For Oner apply only supported fields. Use an edit for the human assignee, checklist and
status. Keep the pull request in the team task until the verified result comment. Check
existing comments before posting, since Oner comments are append-only. Keep technical
updates in the team task. For external trackers follow their own workflow.

Before the first write, read the issue: its status, checklist, parent, attachments, and which
changes the tracker's automation makes on a branch, a pull request, or a merge. Leave a change
to the automation, then read the issue back and make the change yourself when it did not
happen.

| Moment | Status | Write |
| --- | --- | --- |
| Work starts (in `oneshot`, once the gate is settled) | the first started status, unless already started, done, or canceled | none |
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

## When a write fails

A tracker write that fails, or a session with no tracker tool, is one line in the report
naming the update not made. It does not stop the work.
