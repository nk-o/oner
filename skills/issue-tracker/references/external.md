# External trackers

For a home the user, the linked task or the project's instructions selected outside Oner, such as
GitHub Issues or Jira. `SKILL.md`, [writing to the tracker](writing.md) and the `lead` skill
apply, with these differences.

## The home

Use the tracker's own tools in this session, and never mirror an update to a second tracker. With
no tool for it, work goes on without tracker writes, the report names each update not made, and
`lead` treats the project as having no home. A tool that works but has no team or project for
this repository is a question for the user, with creating one as the recommendation when the
user's other repositories use that tracker. `lead` asks it at its stop, and the plan waits in
the program folder until it is answered.

An issue is also in progress elsewhere when it has an open `agent` sub-issue, which an older
version of `lead` created.

## The lifecycle

Before the first write, also read which changes the tracker's automation makes on a branch, a pull request, or a merge. Leave a change to the automation, then
read the issue back and make the change yourself when it did not happen. Move an issue marked
`part` back to started when the automation took it further.

The comments in the table of **The lifecycle** stay. Set only these statuses, in the tracker's own
terms, and leave the rest to its workflow, where it puts a new issue included:

- work that starts, or goes back for rework, takes the first started status;
- `In review` is the review status;
- merged or shipped, and verified, is done;
- dropped work goes back to the status it had.

When the pull request opens, attach it to the issue as a link if the tracker did not. A result
comment can be edited where the tracker supports it.

After a merge by hand, only the tracker's own automation closes the parent.

## New and related issues

Before creating an issue, search the open and closed ones and read each close match. When the
result of a search or a create is unknown, create nothing until the tracker's history shows what
happened.

A related issue from the start's search, a follow-up this session creates, and a match found for
one get a related link to the in-scope issue, and no comment. That link is the one write allowed
on an issue out of scope.

## The pull request

End the body with the issue's closing keyword (`Fixes ENG-123`, `Closes #42`). One that finishes
only part of it, such as a spec, one stage, or an issue marked `part`, carries a partial reference
(`Part of ENG-123`, `Refs #42`). A `lead` stage's pull request refers to its owner issue that way
too, because the issue stays open until production verifies its last stage.

## Team tasks

`task add --outcome <stable tracker ID> --tracker <issue URL> --goal "<one line>"` finds the
task the import made for that outcome. Oner Cloud creates tasks only for Oner issues, so
without a match the command refuses: say so and keep the work local. The human assignee,
priority, workflow status and links stay in the tracker: make a requested assignment there and
read it back.

## Initiatives

Put a plan's order into milestones and blocked-by relations, and read both when `lead` takes a
plan. `tracker.json` names the tracker, its project and the issue ids.
