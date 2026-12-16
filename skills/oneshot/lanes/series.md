### Series lane

A series carries one approved program through several pull requests. Each stage gets its own
branch and pull request and runs the feature lane and the shared tail like any run, then is
released to production and verified there before the stages that depend on it start. The user
approves the program and its release once, at the gate, or the release setting approves the
release, per **The authorization** below. After that the series runs to its last stage and
stops only where **Waiting** in [the production reference](../references/production.md) says.

The production reference holds the facts, `program.json`, every action `series.mjs next` prints,
waiting, and failure. This lane adds what only a program of several stages needs.

1. **Decide the split.** Feature lane step 1 sends you here after `brainstorm`'s phase 1 when
   the work cannot ship as one pull request. Every stage costs a full pass: review, CI, merge,
   deploy, and a production check, an hour or more before the next stage starts. So a stage
   boundary needs one of these reasons, and the stage map names it on each line:
   - **Order.** One change has to be in production before the next can land: an
     expand-and-contract migration, a backfill before a constraint, a contract its consumers
     adopt before the old one goes.
   - **Production fact.** The next piece is designed or tuned on what an earlier one shows in
     production: real usage, a measurement, a benchmark, a decision deferred until then.
   - **Separate risk.** A capability a user or an operator can notice, in another subsystem or
     on another surface, whose failure in production must not hold back or roll back the
     rest.
   - **Outside gate.** A date, a provider's approval, an operator step, or a person's answer
     that one part waits for and the rest does not.

   Size is not a reason, and neither is review size or preparing code a later stage switches
   on. Code no caller reaches ships in the pull request that switches it on, and a capability's
   schema, helpers, and activation are one stage unless one of the reasons stands between them.
   A stage too large for one session is built task by task inside its stage run, a delegate per
   task, its review scoped by commit range with `--base`. A stage that grows while it is built
   stays one stage. Without one of these reasons the work stays one run and one pull request.
   Decide it with its reason, and the gate shows it.
2. **Open the program.** Feature lane step 1 already switched the run log to this lane. The log
   stays with `Status. running` until step 4 moves it.
3. **Gate.** Present these during `brainstorm`'s phase 2.
   - **The stage map**, one line per stage: what it ships, which stages it waits for, the reason
     from step 1, and whether it carries a migration.
   - **The release facts**, per **The facts** in the production reference, each run once against
     production and shown with what it printed. None of them is a question.
   - **The operator steps.** Any step the plan runs against a provider outside the pipeline,
     such as copying stored files or reading a recovery bucket, is tried once under the host's
     permission mode before the gate, as a dry run where it has one. List each refusal with the
     allow rule or credential it needs, so the user grants them all at this stop instead of one
     per stage.
   - **The authorization**, asked only when the user's words and the release setting leave it
     open: authorize the series' release; build stage one only and end at its pull request,
     which is the ordinary run; or change the split.

   **The authorization** covers this program's stages and nothing else: merging each stage
   with the command `next` prints, waiting for the repository's own pipeline to deploy and
   migrate, the approved read-only production checks, fix-forward pull requests within the
   spec, and removing a finished stage's worktree. It does not cover work outside the spec, a
   write to production outside the pipeline (no manual migration, and no data a check writes
   unless the user approved that write here), a new external reviewer, dropping data the spec
   does not drop, or an action the host asks to confirm when it happens. Record the user's
   words, or a resumed run's `Auto.` line unless withdrawn. Outside **Away**, when this
   install's `{{oneshot_release}}` setting is `production`, record `oneshot.release:
   production` for `Outcome. nothing to settle`, `answered`, or `approved <path>`. Honor a
   request to stop at the pull request. Without authorization, leave the field out, build stage
   one to its pull request, and run `series.mjs wait input "authorize the release of <program
   folder>"`. When the user answers, `series.mjs resume --authorization "<their words>"` is the
   only way the field is written later.

   The hard stops still stop. A migration or data shape the approved spec sets is settled, even
   one that does more than add, so only one the spec does not cover stops the series. A stage
   run takes a migration its plan does not name when it only adds, with an `Attention.` line,
   and writes a production check that reads the new table or column into `release/`; the
   coordinator adds it with `series.mjs amend --stage <id> --accept "<command>"` before
   `merge`, so the stage cannot pass while the migration is unapplied. One that changes
   existing data, or one found while another unmerged stage carries `migrations` or `serial`,
   comes back unanswered, because two schema stages never build side by side. A decision that
   can only be settled once an earlier stage is in production is the first task of its stage,
   asked as a `decision` wait when it starts if it is on the stop list, and otherwise taken by
   the stage run.
4. **Spec.** Run `spec` unattended at full depth into the program folder. plan.md holds one
   stage per series stage, in dependency order, under the ids `program.json` uses, and no size
   limit that splits a stage. Each stage's Verify step names the production checks it must
   pass, and its `program.json` entry carries them as `accept`. Every migration is
   forward-compatible: each stage's code works on the schema before and after its migration,
   and no stage relies on a down migration. Move the run folder to the primary checkout per
   **The program** in the production reference, write `program.json`, and `run.mjs status
   series --log <its new path>`, which tells the hook that `program.json` now holds the state. The log keeps
   **Gate** and **Assumptions** for the whole series. Then run `series.mjs next`.
5. **Run the stages** per **Driving it** in the production reference, with these rules for a
   program of several stages.

   **The coordinator drives, and a delegate builds.** The coordinator's context is what every
   later turn pays for, so it holds `next`, merges, production checks, the series log, and the
   user's questions, and hands out the rest. Each stage run goes to a fresh background delegate
   with the provider, model and effort `lead` recorded, else per **Delegating**, in its own
   checkout, and so does long browser or provider work. For a dispatched program, even when
   the dispatcher coordinates it directly, attach the task's inbox before the first launch
   with `run.mjs inbox --log <series log> --attach <absolute inbox path>`. Give each delegate
   the [Finish check](../SKILL.md) with that log, including on replacement.
   Keep that path in `## Now` for takeover. The delegate returns its pull request
   and a few lines of summary. Read the pull request's `--stat` and the stage log's **Review**
   and **Checks**, not its transcript: the stage's tail already gave the diff two readers, so
   open code only where the review left an **Attention** line or a deferred finding. Rule on
   the decisions the stage run reports. For a view its reviewers did not give, consult another
   provider through `{{skills_dir}}/external-review/ext-review.sh --ask <question file>`, never
   through a delegate on the real checkout. A fix, a red check, review feedback, or a scope
   change after a delegate finished goes to a fresh delegate with the whole scope. The
   coordinator writes no code on a stage branch and nothing into a running delegate's
   checkout; its one commit there is an `update` that merges without a conflict. Confirm a
   cancelled delegate ended before replacing it. Where the host can start no delegate, run
   `ended` for the launch's reservation and `series.mjs wait input "a session for stage <id>"
   --stage <id>`, give the user the stage's brief to start in a new session in its checkout, and
   take the pull request from there.

   **A stage run** is an ordinary oneshot run in the stage's checkout, with `Lane. feature` and
   one more line, `Series. <program folder> stage <id>`. Use the absolute folder so `inbox`,
   `next` and `done` see finish directly. Pass the coordinator's check to nested delegates.
   Copy the program's spec.md into its
   folder, and write its plan.md from the program plan's `Planned at.` line, Done when,
   Decisions, and this stage's tasks alone, so its `implement` builds this stage and checks
   what earlier stages changed under its tasks. Skip Ground and gate and Spec as `approved
   program <folder>, stage <id>`, then work Split the work, Pin, Build, and the tail through
   Ship. Its Verify step also writes the stage's production check into the program's
   `release/`, runs it against production as it is, and logs that it fails there, or why no
   read-only check can see the stage. Its report is a status note, because the series goes on.
   An open pull request finishes the stage run, not the stage. A stage of a `lead` program writes
   nothing to the tracker, a `fix-forward` run included: its coordinator writes the owner issue
   per **Initiatives** in `issue-tracker`, and the run's `Issue.` line reads `none (the
   coordinator writes <owner issue>)`.

   **What a stage creates for its checks, it removes.** A local database, container, bucket, or
   temporary directory a stage run makes is named with the stage id, such as
   `<app>_<stage>_<purpose>`, listed in **Checks** with the command that removes it, and
   removed before Ship. The coordinator checks none is left when the stage is done. One a later
   stage needs stays and goes into `## Now` with that stage.

   **Parallel stages.** Independent stages run together, each on its own background delegate.
   Bind each launch before running `next` to admit another. The brief opens with the
   instruction to load `oneshot` and read **A stage run** in `lanes/series.md`, then holds the
   program folder's absolute path, the stage id, its branch and checkout, the decision lines
   that bear on the stage as text (the series log's **Gate** and `decided:` lines, and the
   board's **Decisions** lines that cover the program), and these rules: run the stage through
   Ship and never touch `program.json`, merge, or deploy; return a hard-stop question, or the
   failing cases of a QA pass still `Not approve` at Ship, unanswered in the summary; remove
   what it creates; write the stage's production check. Its check is an open pull request whose
   checks are running, or that summary. The coordinator puts a returned question to the user
   per **Waiting** and does not settle it for the delegate. Merges, deploys, and production
   checks go one stage at a time, and `next` holds the rest. When the user named a model for
   this run, pass it as each delegate's `model`.

   **Changing the plan.** When the user revises the program while it runs, rewrite `spec.md`
   and `plan.md`, write the full list of stages that should remain pending to a file in the
   shape of `program.json`'s `stages`, and run `series.mjs amend --stages <file> --approval
   "<the user's words>"`, with `--drop <id>` for each pending stage the user approved removing.
   When the user's own message asks for the new stage, that message is the approval: amend and
   show the new stage map in a status note. Ask first only when the change alters a started
   stage or a gate decision, drops data, touches payments, or reaches a hard stop the first
   authorization never named: `wait decision`, show the new map, ask the approval and the
   release of the new stages as one question, amend with the answer, then `resume`. `amend`
   keeps every started stage as it is, so an approved change to one goes to a fresh delegate
   with the whole scope, and a migration for one goes into a new stage that declares
   `migrations` and `serial`. Release commands change with `--release <file>`.

   **Work outside the series.** The user's own pull requests land on the default branch, and
   `next` brings each stage up to date with an `update`. A side pull request this session
   merges waits until no stage is between its merge and its verification, so a production
   check reads one change at a time. When one changes what a done stage shipped, add a line to
   the series log's **Assumptions** naming both.

   **Cleanup.** `next` copies each open stage's run folder into the program's `stages/<id>/` on
   every pass and once more when the stage closes, so `cleanup` removes only its worktree and
   dev servers. Never delete the program folder. `dev-tidy` leaves the worktrees and branches
   of every stage not yet done.

   **A team task.** When the program's outcome is a team task, the coordinator holds its one
   attempt: `task start` when the stages start, `task pause --no-code` once every open
   stage branch is pushed, since the stages' pull requests carry the work, before handing the series to
   another computer, and `task finish` once the last stage is verified, per [Attempts and
   handoff](../references/team.md#attempts-and-handoff). Stage runs open without
   `--team-task`, because parallel stages of one task would each need the attempt.

   **The series log is the handoff**, per **The handoff** in the production reference. The
   program folder holds everything a new coordinator on any host needs: `program.json` for the
   state, `spec.md` and `plan.md` for the contract, `release/` for the tools, `stages/` for every
   stage run, and `oneshot.md` for the rest. After a resume, a `build` stage gets a fresh
   delegate with the same brief when the host shows its delegate ended, or cannot show it and
   the checkout's head and run log are unchanged since `## Now` was written; the stage run
   resumes from its own log. When the checkout changed and the host cannot show its delegate,
   write the head and log state seen into `## Now`, and the next session that finds both
   unchanged starts the fresh delegate. Where the host can start a new session, hand off after
   every stage `next` records as done, never in the middle of one.
6. **Report** per **Report** in the production reference, then per the skill's Report section,
   with one line per stage in place of the single link: what it changed for the people who use
   the product, with its pull request as a link. A stage production did not verify says so. A
   series that stops short reports the same lines, and each open stage says what it waits on.
