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
and UUID together in the run log. Refresh team data before deciding, include completed and archived
records before creating, and read back each confirmed write. On pending, blocked or conflicting delivery,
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

## Before a write, and at the end

Read [writing to the tracker](references/writing.md) before the first status change, comment or
new issue, and when a session ends that worked on an in-scope issue or found follow-up work. It holds **The lifecycle**,
**At the end of the session**, **Writing to the tracker**, **The pull request**, **Initiatives**
for a `lead` owner issue, and **Audit on request**.

A tracker write that fails, or a session with no tracker tool, is one line in the report naming
the update not made. It does not stop the work.
