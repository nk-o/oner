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

An issue is also in scope when the pull request or the spec names it with a closing keyword or a
partial reference. An issue is also in progress elsewhere when it has an open `agent` sub-issue,
which an older version of `lead` created.

## The lifecycle

Before the first write, read the issue's attachments too, and which changes the tracker's
automation makes on a branch, a pull request, or a merge. Leave a change to the automation, then
read the issue back and make the change yourself when it did not happen. Move an issue marked
`part` back to started when the automation took it further.

The moments and comments in the table of **The lifecycle** stay. The statuses are the tracker's
own:

- started is its first started status;
- `In review` is its review status;
- work that waits on someone, or stopped for now, leaves the status unchanged;
- the others are its closest equivalents.

When the pull request opens, attach it to the issue as a link if the tracker did not. A result
comment can be edited where the tracker supports it.

After a merge by hand, only the tracker's own automation closes the parent.

## Related issues

A related issue from the start's search, a follow-up this session creates, and a match found for
one get a related link to the in-scope issue, and no comment. That link is the one write allowed
on an issue out of scope.

## The pull request

End the body with the issue's closing keyword (`Fixes ENG-123`, `Closes #42`). One that finishes
only part of it, such as a spec, one stage, or an issue marked `part`, carries a partial reference
(`Part of ENG-123`, `Refs #42`). A `lead` stage's pull request refers to its owner issue that way
too, because the issue stays open until production verifies its last stage.

## Team tasks

Register the shared task with `task add --outcome <stable tracker ID> --tracker <issue URL> --goal
"<one line>"`. The human assignee, priority, workflow status and links stay in the tracker: make
a requested assignment there and read it back. When the create response is missing, read the
tracker's history before retrying.

## Initiatives

Put a plan's order into milestones and blocked-by relations, and read both when `lead` takes a
plan. `tracker.json` names the tracker, its project and the issue ids.
