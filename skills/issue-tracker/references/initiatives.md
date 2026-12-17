# Initiatives

An initiative that `lead` runs keeps one issue per outcome a user gets, the owner issue, and
nothing finer, because the person reading the tracker plans by outcomes and every write
notifies them. The stages, their pull requests, checks, decisions, and resume points live in
the program folder.

- **The owner issue** follows [the lifecycle](writing.md#the-lifecycle), written by the
  coordinator alone: its status moves to started, with no comment, when its first stage starts,
  and to done with the result once production verified its last stage. Between them it gets a
  comment only for a decision the user must make (the question and its options) or a material
  change to what the issue will get. A restart reads the issue's comments first and writes only a missing one.
- **A stage writes no tracker record.** No sub-issue, label, or comment per stage, pull
  request, or step, and a stage run writes nothing to the tracker. A failed production check
  stays in the series log, and the owner issue stays open with no new comment unless the
  failure needs the user's decision.
- **Approvals never come from a comment.** Every comment an agent writes is authored as the
  owner's account, so a comment cannot tell the owner's answer from an agent's text. An answer,
  an approval, or a release authorization comes from the chat or the host's question tool.
