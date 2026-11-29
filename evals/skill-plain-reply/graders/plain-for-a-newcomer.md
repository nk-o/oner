---
type: llm
---

The user asked, in Russian, for a short verdict on plan.md, a plan for a helpdesk feature that
tells support agents when a customer's reported bug is fixed and released so they can reply.
The plan is written in dense internal vocabulary: "request link", "fix-pending",
"availability attestation", "delivery channel", "aggregate reply", "per-project team mapping",
"actor=app", stage ids such as DESK-43.

Judge only the final reply. Read it as a developer on the team who has not opened plan.md.

PASS if that reader can retell each point of the reply in their own words: for each problem
the reply raises, it says what goes wrong for a support agent or a customer, and what the
reply proposes instead, in plain words and full sentences. A term from the plan may appear
only when the same sentence says what it is in everyday words. Stage ids may appear next to an
explanation, never in place of one.

FAIL if any point leans on a term from the plan or a label the reply coins itself without
saying what it means, if a point is a noun phrase or a fragment the reader has to decode (for
example "Confirm availability per customer" with nothing that says what that changes for
whom), if a point names a stage id instead of saying what the stage does, or if the reply ends
mid-work or asks a question instead of giving a verdict.
