---
name: issue-tracker
description: >-
  Keeps tracker issues (Linear, GitHub Issues, Jira, any other) in step with the work: finds
  the issue a task belongs to before the work starts, moves its status, ticks its checklist,
  closes it and its parent when the work is done, opens linked issues for work found on the
  way, and keeps tracker text short. Use when a task starts in a repository whose issues live
  in a tracker, when that work opens a pull request, gets blocked, merges, ships, stops, or is
  dropped, before creating any issue, and when asked to audit the tracker for issues already
  done.
---

# Issue tracker

Which issues are in scope, and the permission to write to them, are in **Issue trackers** in
`AGENTS.md`. This skill is what those writes are. Use whatever tracker tool the session has.

## The home

The home is the team or project this repository's issues live in. Find it once per run, first
match wins: the team of an issue already in scope; a team or project the repository's
`AGENTS.md`, `CLAUDE.md`, or README names; the team whose keys (`ENG-123`) appear in
`git log -50 --format='%s %b %D'`; a project in the tracker named after the repository; the
repository's own GitHub Issues when it has any open. A `#123` in a commit counts as an issue
only when `gh issue view 123 --json url` prints an `/issues/` URL, because pull request numbers
pass that command too. With no tracker tool or no home, the run searches nothing and opens no
issue, and still keeps the issues already in scope current.

## Find the issue before the work

Done when the run log's `Issue.` line names each issue the task belongs to, or reads
`none (searched: <terms>)` or `none (no tracker home)`.

First take the issues the task already names: the brief, the branch name, the pull request,
the spec. A stage of a series takes its series log's `Issue.` line, and a `lead` stage the
sub-issue its brief carries, and neither searches. Otherwise search the home's open issues,
started ones included, with two or three terms from the task, such as the feature's name, the
screen, or the error text, and read the description of each match that looks close.

- **The task is what the issue asks for**, all of it or a part. The issue is in scope: put it
  on the `Issue.` line, with `part` when the task covers only some of it. Several can be.
- **The issue is in progress elsewhere**: it has an open pull request, or an `agent`
  sub-issue that is not done, from work other than this run and its series. Ask the user,
  before the work's first edit, whether to wait for that work, join it, or go on separately.
  Waiting is the recommendation, and a run that takes it ends `stopped: <issue> in progress
  in <link>`.
- **The issue is related but not the same**, such as a neighbouring screen or an older plan of
  the same area. Name it in the run log. At the end it gets a related link to the issue this
  work closes.
- **Nothing matches.** The work opens no issue for itself.

## The lifecycle

Before the first write, read the issue: its status, checklist, parent, attachments, and which
changes the tracker's automation makes on a branch, a pull request, or a merge. Leave a change
to the automation, then read the issue back and make the change yourself when it did not
happen.

| Moment | Status | Write |
| --- | --- | --- |
| Work starts (in `oneshot`, once the gate is settled) | the first started status, unless already started, done, or canceled | none |
| A checklist item is done and verified | unchanged | tick it, and change no other text in the description |
| A pull request opens | review, when it closes the issue and the automation did not move it | the pull request as a link attachment when the tracker did not attach it |
| The work waits on someone other than the user | unchanged | a comment of its own: who and what |
| The work that closes the issue merged, or shipped without a pull request | done | none beyond the closing comment |
| The work is dropped before it ships | the status it had before | the closing comment says why |

An issue marked `part` moves to started like any other and stays there, moved back when the
automation took it further: the work ticks what it did, and the closing comment names what is
left. A question for the user is asked in the chat, and only
a `lead` owner issue also records it, per **Layers**.

## At the end of the session

Done when every in-scope issue was read back after the last write and its status is in the
report.

Every session that worked on an in-scope issue ends here, whether its work merged, waits at a
pull request, stopped, or was dropped.

1. **The issue.** Read it, apply the lifecycle row for where the work ended, and read it back.
   Write the closing comment now, even when the pull request is still open, because the
   session that opened it may be the last one that knows what it ships. A later session that
   merges it reads the status back and edits that comment's waiting part away. A `lead`
   sub-issue gets no closing comment and no status change here, per **Layers**.
2. **The parent.** After an issue closes, read its parent. Close it with a one-sentence
   comment when every sub-issue is done or canceled and its description asks for nothing that
   none of them covered. Otherwise leave it open and name what is left in the run log. A parent
   that `lead`'s `tracker.json` names as an owner issue is `lead`'s to close. Go no higher
   than the parent. After a merge by hand, only the tracker's own automation closes the
   parent, such as Linear's parent auto-close in the team's workflow settings.
3. **Work found on the way.** Each follow-up the run log or the report names, such as a second
   change a user would notice or an unrelated problem, gets an issue. Search the home for it
   first, as in **Find the issue**. A match gets a related link and no comment. Otherwise
   create one in the home: a title, one to three sentences on what a user would notice, and a
   related link to the in-scope issue. Name each in the closing comment.
4. **Related issues** from the start's search get a related link to the in-scope issue.

## Writing to the tracker

The person reading an issue wants its state in a glance, and every comment notifies them.

- Write in the language the user's rules set for tracker text, else the issue's own.
- A comment is at most three plain sentences: what changed for a user, what is left, what it
  waits on. The closing comment also names each part of the description the work did not
  follow, and why.
- What a later agent needs (repository, branch, pushed commit, pull request, last verified
  step, checks run) goes below those sentences in one collapsed block, titled in the comment's
  language: `>>> Title` and a closing `>>>` line in Linear, `<details><summary>Title</summary>`
  on GitHub, and a last paragraph under that title where the tracker has no collapsed block.
  Nothing technical goes above it. Link the pull request and the issues, and leave local
  paths, such as a run log's absolute path, out of every comment.
- One closing comment per issue per session. A later write in the same session edits it
  instead of adding one. A waiting comment stays a comment of its own, because it has to
  notify, and the comments of **Layers** follow their own rule.

## The pull request

A pull request that finishes the issue ends its body with the keyword the tracker closes on
(`Fixes ENG-123`, `Closes #42`). One that finishes only part of it, such as a spec, one stage,
or an issue marked `part`, carries a partial reference (`Part of ENG-123`, `Refs #42`), and so
does a `lead` stage's pull request for its sub-issue, per **Layers**.

## Layers

An initiative that `lead` runs keeps two layers in the tracker, because the owner reads one and
the executors write the other.

- **The owner issue** holds one outcome a user gets. It gets three comments, each its own:
  started, waits on you (the question and its options), and shipped (what the user now gets).
  None carries a commit, a branch, a path, code, or a log line. These replace the lifecycle's
  comments.
- **The `agent` sub-issue** holds one stage, which is one pull request. It sits under its owner
  issue, labeled `agent` and the executor's name, such as `codex`. It carries one agent
  comment, created when the stage starts and edited in place at every step after: one sentence
  on where the stage stands (started, pull request open, waits on what, merged, released), and
  the resume pointer in the collapsed block. It has one writer at a time: the stage run until
  its pull request opens, with that edit as its last write, then the coordinator. The stage's
  pull request refers to the sub-issue with a partial reference, never a closing keyword,
  because the sub-issue stays open until production verifies the stage. The coordinator closes
  it when `series.mjs next` records the stage done, and a failed production check leaves it
  open with its comment edited to say so.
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
