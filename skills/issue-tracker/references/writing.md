# Writing to the tracker

## The lifecycle

Before the first write, read the issue: its status, checklist, comments, attachments and parent.
When work starts, keep the current status if the issue is already started, done, or canceled. This
table alone sets the status of an Oner issue:

| Moment | Status | Write |
| --- | --- | --- |
| Recorded, with no plan to do it yet | `Backlog` | none |
| Planned and not started | `To do` | none |
| Work starts (in `oneshot`, once the gate is settled), its open pull request covers only part of the issue, or a review sent it back for rework | `In progress` | none |
| A checklist item is done and verified | unchanged | tick it, and change no other text in the description |
| The author's work on the whole issue is done and waits for a review, a merge or a check of the result. For code, once the pull request that closes the issue opens | `In review` | none |
| Work cannot go on without someone's answer or action | `Needs decision` | for someone other than the user, a comment of its own: who and what |
| Work stopped for now and will resume | `Paused` | none |
| Merged or shipped, and verified | `Done` | the result |
| What the issue will get changes materially | unchanged | a comment of its own: what changed and why |
| This attempt is dropped and the issue still stands | the one it had before, or the closest accepted one | a comment of its own: what changed and why |
| The issue will not be done, or another issue covers it | `Canceled` or `Duplicate` | a comment of its own: why, or which issue |

The result is the issue's one comment about the work, written once the work is verified, never
while it is in progress: no comment at the start, at a pull request, or at the end of a session
whose work is not done yet. An issue marked `part` moves to started like any other and stays
there: the work ticks what it did, and writes the result only when the issue's own outcome is
verified. A question for the user is asked in the chat. A `lead` owner issue follows
[Initiatives](initiatives.md) as well.

## At the end of the session

Done when every in-scope issue was read back after the last write and its status is in the
report.

Every session that worked on an in-scope issue ends here, whether its work merged, waits at a
pull request, stopped, or was dropped.

1. **The issue.** Read it, apply the lifecycle row for where the work ended, and read it back.
   A `lead` stage run skips this step, because its coordinator writes the owner issue.
2. **The parent.** After an issue closes, read its parent. Close it with a one-sentence
   result when every sub-issue is done or canceled and its description asks for nothing that
   none of them covered. Otherwise leave it open and name what is left in the run log. A parent
   that `lead`'s `tracker.json` names as an owner issue is `lead`'s to close. Go no higher
   than the parent.
3. **Work found on the way.** Each follow-up the run log or the report names, such as a second
   change a user would notice or an unrelated problem, gets an issue. Search the home for it
   first, as in **Find the issue**, and leave a match as it is. Otherwise create one in the
   home: a title, one to three sentences on what a user would notice, and the id of the in-scope
   issue when there is one. Name each in the result when the session writes one. With no
   in-scope issue, this step is the whole procedure. With no home, the follow-up stays in the
   report.

## Writing to the tracker

The person reading an issue wants its state in a glance, and every comment notifies them.

- Write in the language the user's rules set for tracker text, else the issue's own.
- The result is at most three plain sentences: what a user now gets, with a link to the pull
  request or the release, and each part of the description the work did not follow, and why.
  A decision or change comment says what it needs or what changed, and for whom.
- No commit, branch, path, code, check output, or log line in any comment. What a later agent
  needs stays in the run log and the pull request.
- One result per issue. Oner comments are append-only, so check the existing ones before posting.
- An Oner id or reference stays in the private run log and team task, out of the pull request.
  The team task keeps the pull request's link until the result comment carries it.
