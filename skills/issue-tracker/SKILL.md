---
name: issue-tracker
description: >-
  Finds, creates, assigns and updates Oner tasks, or issues in an external tracker the user or
  project selected. Use before starting work, at a pull request, block, merge, release or change
  of plans, and when auditing completed issues.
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

So is the parent of one of these, for closing.

## The task home

The session-start context names it: `Task home: Oner project <id>`. Pass that id as `project`
to the commands in [the CLI guide]({{repo_dir}}/docs/projects-cli.md). When that context has no
such line, run `{{skills_dir}}/oneshot/workspace.mjs context` in the checkout the work is in. If it
asks which of several projects owns the repository, ask the user. If it prints no line either, the
project has no home, and the issue line reads `none (no tracker home)`. The `personal` project is
only for explicitly personal work.

Only the user, the linked task or the project's instructions can select an external tracker,
such as GitHub Issues or Jira. An imported issue key, an old commit or an installed connector
does not. When one is selected, it is the home: read [external
trackers](references/external.md) before the search.

When the home cannot be reached, keep the update pending and write it nowhere else.

## Find the issue before the work

Done when the run log's `Issue.` line names each issue the task belongs to, an Oner one by its
project id and `oner:<uuid>`, or reads `none (searched: <terms>)` or `none (no tracker home)`.

First take the issues the task already names: the brief, the branch name, the pull request,
the spec. A stage of a series takes its series log's `Issue.` line, and a `lead` stage the
owner issue its brief names, and neither searches. Otherwise search the home's open issues,
started ones included, with two or three terms from the task, such as the feature's name, the
screen, or the error text, and read the description of each match that looks close.

- **The task is what the issue asks for**, all of it or a part. The issue is in scope: put it
  on the `Issue.` line, with `part` when the task covers only some of it. Several can be.
- **The issue is in progress elsewhere**: it has an open pull request from work other than this
  run and its series. Ask the user, before the work's first edit, whether to wait for that work,
  join it, or go on separately. Waiting is the recommendation, and a run that takes it ends
  `stopped: <issue> in progress in <link>`.
- **The issue is related but not the same**, such as a neighbouring screen or an older plan of
  the same area. Name it in the run log.
- **Nothing matches.** The work opens no issue for itself.

For a team task, an assignment or a postponement, follow [Team
tasks]({{skills_dir}}/oneshot/references/team.md#team-tasks).

## Before a write, and at the end

Read [writing to the tracker](references/writing.md) before the first status change, comment or
new issue, and when a session ends that worked on an in-scope issue or found follow-up work. It
holds **The lifecycle**, **At the end of the session** and what a comment says. An owner issue of
a `lead` program also follows [Initiatives](references/initiatives.md). When the user asks to go
through the tracker and close what is done, follow [the audit](references/audit.md).

A tracker write that fails is one line in the report naming the update not made. It does not
stop the work.
