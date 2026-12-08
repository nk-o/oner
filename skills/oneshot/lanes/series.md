### Series lane

A series carries one approved program through several pull requests. Each stage gets its own
branch and pull request and runs the feature lane and the shared tail like any run. Then it is
merged, deployed, and verified in production before the stages that depend on it start. The
user approves the program and its release once, at the gate, or the release setting
approves the release, per **The authorization** below. After that the series runs to its
last stage and stops only where **Waiting** below says.

`series.mjs`, in the skill's folder, owns the program's state. Call it by absolute path:
`{{skills_dir}}/oneshot/series.mjs`. It reads GitHub, git, and production. It records a
stage's transition only on evidence it saw, and prints the next actions. It never merges,
pushes, or deploys. You do, one command at a time, and run `next` again.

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
     rest. Its production check can fail, because it checks behavior that is live.
   - **Outside gate.** A date, a provider's approval, an operator step, or a person's answer
     that one part waits for and the rest does not.

   Size is not a reason. Neither is review size, a line count, or preparing code that a later
   stage switches on. Code no caller reaches ships in the pull request that switches it on,
   and a capability's schema, helpers, and activation are one stage unless one of the reasons
   above stands between them. A stage too large for one session is built task by task inside
   its stage run, a delegate per task, and its review is scoped by commit range with
   `--base`. A stage that grows while it is built stays one stage.

   Without one of these reasons the work stays one run and one pull request. This is the
   run's call. Write it under **Assumptions** with its reason, and the gate shows it to the
   user.
2. **Open the program.** `run.mjs done "Ground and gate" --skip "the series gate takes its
   place"`, then `run.mjs lane series`, which switches the run log to this lane. The log stays where it is, with `Status. running`, until step 4
   moves it, so the hook keeps reminding through the gate and the spec.
3. **Gate.** Present these items during `brainstorm`'s phase 2.
   - **The stage map**, one line per stage: what it ships, which stages it waits for, the
     reason from step 1 that makes it a stage of its own, and whether it carries a migration.
   - **The release.** The merge method the repository uses, the checks GitHub must report
     green or, where CI does not run on pull requests, the local gate command that replaces
     them as `release.localGate`, the command that prints the commit production runs, the command that proves a
     stage's migrations are applied, the read-only production checks, and the timeout. The
     production checks include one for each live behavior a stage could break without an error,
     such as a page's analytics collection request from a fresh browser profile, recorded and
     aborted so the check counts no visit. Each
     is a fact you find before the gate, in the CI workflows, the deploy provider, and the
     project's `AGENTS.md`. None of them is a question. Each command runs from the primary
     checkout, where a deploy provider's local project link lives, but that checkout's files
     can be older than production, so a command calls a production URL, the provider's CLI,
     or `gh`, never a script of the repository. A script or query a command needs goes in the
     run folder's `release/`, which moves with it in step 4, never in a session scratchpad, a
     tool's own folder, or a temporary directory, because the agent that continues the series
     may run on another host. `series.mjs` refuses a command that calls a file under the home
     directory outside the program folder. Run each one once before the gate, against
     production as it is, and show what it printed. A permission or grant check asks the system
     for the target role's effective access, not a listing filtered by the caller's own
     rights, and includes a grant known to exist as a positive control.
   - **The operator steps.** Any step the plan runs against a provider outside the pipeline,
     such as copying stored files or reading a recovery bucket, is tried once under the
     host's permission mode before the gate, as a dry run where the step has one. List each
     refusal with the allow rule or the credential it needs, so the user grants them all at
     this stop instead of one per stage.
   - **The authorization**, asked only when the user's words and the release setting leave it open,
     per the paragraph below. The options are: authorize the
     series' release; build stage one only and end at its pull request, which is the
     ordinary run; or change the split.

   The authorization covers this program's stages and nothing else: merging each stage's
   pull request with the command `next` prints, waiting for the repository's own pipeline to
   deploy and migrate, running the approved read-only production checks, opening fix-forward
   pull requests within the spec, and removing a finished stage's worktree with `wt.sh
   finish`. It does not cover work outside the spec, a write to production outside the
   pipeline (no manual migration, and no data a check writes unless the user approved that
   write here), a new external reviewer, dropping data the spec does not drop, or an action
   the host asks to confirm when it happens.

   Show the stage map once as a status note. Record the user's words authorizing this
   series, including a resumed run's existing `Auto.` authorization, unless withdrawn.
   Outside **Away**, when this install's `{{oneshot_release}}` setting is `production`, record
   `oneshot.release: production` for `Outcome. nothing to settle`, `answered`, or
   `approved <path>`. Honor a request to stop at the PR. If release is still undecided, ask once
   unless the user is away. Without authorization, leave it out of
   `program.json`, build stage one to its pull request, and run `series.mjs wait input
   "authorize the release of <program folder>"`. When the user answers, run `series.mjs resume
   --authorization "<their words>"`, which is the only way the field is written later.

   The hard stops still stop. A migration or data shape the approved spec already sets is
   settled, even one that does more than add, so only one the spec does not cover stops the
   series. A stage with a migration file carries `migrations`, and a stored shape with no
   file is proved by the stage's `accept` check. A stage run takes a migration its plan does
   not name when it only adds, such as a new nullable column or a new table, with an
   `Attention.` line, because a started stage's `migrations` flag cannot change. It writes a
   production check that reads the new table or column into the program's `release/` and
   names it in its summary, and the coordinator adds it with `series.mjs amend --stage <id>
   --accept "<command>"` before `merge`, even beside the stage's planned check, so the stage
   cannot pass while the migration is unapplied. The `merge` action runs the tail's
   **Migration checks** on it, and a failure in production goes to fix-forward as an
   acceptance failure, which suits a change that only adds. One that changes existing data,
   or one found while another unmerged stage carries `migrations` or `serial`, comes back
   unanswered, because two schema stages never build side by side. A decision that can only
   be settled once an earlier stage is in production stays in the plan as the first task of
   its stage. When that stage starts, the series asks it as a `decision` wait if it is on the
   stop list in **Decisions** in `AGENTS.md`, and otherwise the stage run takes it.
4. **Spec.** Run `spec` unattended at full depth into the program folder. plan.md holds one
   stage per series stage, in dependency order, under the ids `program.json` uses, and no
   size limit that splits a stage. Each
   stage's Verify step names the production checks it must pass, and each stage in
   `program.json` carries them as its own `accept`. A check that only proves production runs
   the merge passes every stage, so `next` holds a merge until the stage has one, or an
   `acceptWaived` reason when no read-only check can see what the stage ships. A check reads
   a response into a variable before matching it, because `curl | grep -q` under `pipefail`
   fails on a match when `grep` closes the pipe early. Every migration is
   forward-compatible: the code each stage ships works on the schema before and after its
   migration, so a deploy can run while the previous release is live, and no stage relies on
   a down migration. Then move the run folder to the primary checkout, the first entry of
   `git worktree list`, so a branch switch or a removed stage worktree never touches it:
   `<primary>/.oner/NNN-slug/`, taking the next free number there when its own is taken.
   Write `program.json` into it, and `run.mjs status series --log <its new path>`, which tells
   the run-log hook that `program.json` now holds the state. The log keeps **Gate** and **Assumptions**
   for the whole series.

   ```json
   {
     "status": "running",
     "authorization": "<the user's answer, verbatim; left out when they have not given one>",
     "release": {
       "merge": "squash",
       "checks": ["test", "build"],
       "deployed": "curl -fsS https://app.example.test/version",
       "migrations": "<exits 0 once $SERIES_COMMIT's migrations are applied>",
       "accept": ["<a read-only production check>"],
       "timeoutMinutes": 30
     },
     "stages": [
       { "id": "schema", "title": "Add the nullable column", "migrations": true, "accept": ["<check>"] },
       { "id": "backfill", "title": "Fill the column", "after": ["schema"], "accept": ["<check>"] }
     ]
   }
   ```

   `deployed` prints the commit production runs. `migrations` and every `accept` command exit
   0 to pass, and read `SERIES_STAGE`, `SERIES_COMMIT` (the stage's merge commit), and
   `SERIES_DEPLOYED`. `deployed` may print more than the commit: the first full sha in its
   output that names a commit wins, then the first short one. `checks` names at least one check every head must report, beyond
   whatever else reports. `base` defaults to the remote's default branch, and a stage's
   `branch` to `<slug>-<id>`. `parallel`, a whole number of 1 or more, caps how many stages
   are built at once, counting those whose pull request is open but not yet approved for
   merge. The installed `orchestration.parallel` is `{{orchestration_parallel}}` and controls
   worker slots across the machine. At `auto`, the machine grants a slot at normal memory
   pressure and caps live slots at four when no pressure signal is available. A number sets
   the machine-wide cap. Warning or critical pressure queues launches after the idle-server reap.
   Without release authorization, the program builds at most one stage. A stage that touches the schema, migrations, a lockfile, or deploy config
   sets `"serial": true`, and never builds beside another serial stage that has not merged.
   Every other field is written by `series.mjs`. After this step
   `program.json` changes only through `series.mjs`, `amend` included, never by hand. Run
   `series.mjs next`. A record it refuses names the field.
5. **Run the stages.** Run `next`, take every action it prints, from the first line down, and
   run `next` again, until it prints `complete` or `stopped`. Read its whole output: a pipe through
   `head`, `tail`, or `sed` drops the actions sorted last. In T3 Code, [link every stage PR to
   the top-level thread](../../pr/references/t3-code.md#link-a-delegated-pr) as soon as its URL is
   available, using `series.mjs report` to recover URLs on takeover or before waiting on a stage PR.
   For series checks and production, `next --wait` is the only wait, per
   **Waiting costs a pass over the whole context**. One session coordinates a series. Another session that only needs its state runs `series.mjs report`, which changes
   nothing.

   | Action | What you do |
   | --- | --- |
   | `start` | Cut the new stage branch from the updated default branch. With `.claude/worktree.json`, use `{{skills_dir}}/worktree/wt.sh new <branch>` unless the client supplies the checkout. Otherwise run `git fetch origin` and `git switch -C <branch> origin/<base>` in the assigned checkout. For T3 Code, follow its [checkout reference](../references/t3-code.md#checkout). Open the stage run there and build it. |
   | `attach` | Ask the host about the worker the detail names, including when its pull request is already open. Running: `bind` it again. Ended: `ended --attempt <id>` and `next`. When the host cannot tell, ask the user before starting a replacement. If the detail names a series runner, leave the program with that runner. |
   | `review` | Check the pull request at the named head, then run `series.mjs reviewed --stage <id> --head <full sha>` once the review passes. A conflict-free update from the base keeps the review. |
   | `tracker` | Find the stage's sub-issue in `tracker.json`. Edit its agent comment to say the stage is released, creating it only when missing, and move the sub-issue to done, since only the coordinator closes it. Read both back and compare, then run `series.mjs tracked --stage <id>`. A retry edits the same comment. |
   | `build` | Work the stage run until its pull request is open. |
   | `restart` | The branch was cut before a stage it needs was merged. Remove it and start again. |
   | `fix` | A fresh delegate handles the [PR event](../../pr-wait/references/events.md) named by `next` in the stage's checkout, and pushes. It does not wait. |
   | `update` | Merge the default branch into the stage's branch, run `green-repo`, and push. `next` asks for this whenever the head lacks a stage merged since the branch was cut, whatever GitHub's own setting. |
   | `merge` | A stage that carries a migration or a stored shape runs the tail's **Migration checks** first, per their merge-time rule. With a local gate, the action names it: run it first in the stage's checkout, and when it fails, stop the merge and work the failure as a `fix`. Run the printed `gh pr merge` command exactly, as a command of its own, then `next`. `--match-head-commit` lets the merge through only for the head whose checks `next` verified. |
   | `accept` | Record the production check the stage run wrote, with `series.mjs amend --stage <id> --accept "<command>"`, once its log shows the check failing on production as it is. When the stage run wrote none, a fresh delegate writes it. When no read-only check can see the stage, record `--waive-accept "<reason>"` instead. |
   | `wait-checks`, `wait-merge`, `wait-deploy`, `wait-verify`, `wait-slot`, `hold` | Run `series.mjs next --wait 1800`. It returns once an action other than a wait appears. Where the client wakes the session when background work ends, run it in the background and follow the client's handoff before ending the turn. In T3 Code, read [background work](../references/t3-code.md#background-work). Otherwise run one foreground command and wait with the longest timeout the host allows. |
   | `fix-forward` | Cut the branch it names from the updated default branch and run a stage run there with `Lane. fix`, on the failure it quotes. The stage stays open until the fix passes production. |
   | `ask` | The stage it names now waits on the user. The stages after it wait with it, and so does every merge while it holds the release. Hand the other stages' work to background delegates first, then ask the user what it names, per **Waiting**, and end the turn. A foreground `next --wait` waits until the user has answered. |
   | `asked` | The stage still waits for the answer to a question already asked. Ask it again only if the user has not seen it. |
   | `cleanup` | For a shell-owned worktree, run `wt.sh finish <name>` from outside it, then again with `--yes`. Leave client-owned checkouts and branches to their client, per its reference. If something outside the series still runs there, leave it and name it in the series log's **Now**. `next --wait` does not stop on a cleanup. |
   | `complete` | Go to step 6. |
   | `stopped` | The program was cancelled. Confirm the end of any stage delegates you started through the host, then release their attempts with `ended` and return. |

   The launch actions `start`, `build`, `restart`, `fix`, and `fix-forward` reserve a slot
   and print the attempt id in parentheses at the end of the line. Run
   `series.mjs launch --attempt <id>` immediately before starting the delegate and launch
   only on exit 0. Bind the host's id with `series.mjs bind --attempt <id> --worker <id>`.
   Add `--pid <pid>` for a local process that lives as long as the worker. After `bind`,
   run `next` to sample memory pressure and capacity again before another launch.

   GitHub approval clears a review wait recorded by `next` for `REVIEW_REQUIRED`, while
   a manual review wait clears only through `resume`.

   **The coordinator drives, and a delegate builds.** The coordinator's context is what
   every later turn pays for, so it holds `next`, merges, production checks, the series log,
   and the user's questions, and hands out the rest. Each stage run goes to a fresh
   background delegate on the stage's executor, the one `lead` recorded for it, else this
   session's provider, with the brief under **Parallel stages**, and so does long browser or
   provider work, such as a production canary in a dashboard. It starts per **Delegating** in
   `AGENTS.md`, with a separate checkout for a stage run. The delegate returns its pull
   request and a summary of a few lines. Read the pull request's `--stat` and the stage log's
   **Review** and **Checks**, not its transcript. The stage's tail already gave the diff two
   readers who did not write it, so open code only where the review left an **Attention** line
   or a deferred finding, and do not repeat that review with the same voices. Rule on the
   decisions the stage run reports. Consult another provider only when a decision needs a view
   the stage's reviewers did not give, such as a different model or running code, and then
   through `{{skills_dir}}/external-review/ext-review.sh --ask <question file>` on its
   sanitized snapshot, with a question file that follows that skill's rule on context, never
   through a delegate on the real checkout.

   **Waiting costs a pass over the whole context.** Every wait is one long call: `next
   --wait` for GitHub and production, and the host's wait on a delegate with the longest
   timeout it allows. A loop of short waits, `sleep`, `gh pr checks`, or plain `next` re-reads
   the coordinator's context on every pass and spends more than the stages it waits on.

   A fix for a stage after its delegate finished, a red check, review feedback,
   or a scope change goes to a fresh delegate with the whole scope, never as a second
   message to the finished one. The coordinator writes no code on a stage branch, and nothing
   into a running delegate's checkout. Confirm that a cancelled delegate ended before replacing
   it. The one commit it makes on a stage branch is an `update` that merges without a conflict. Where the
   host can start no delegate, the coordinator still builds nothing: it runs `series.mjs ended
   --attempt <id>` for the launch's unused reservation, then `series.mjs wait input "a session
   for stage <id>" --stage <id>`, gives the user the stage's brief to start in a new session in
   the stage's checkout, and takes the pull request from there.

   **A commit after the review reopens it.** A stage branch that gains a commit after its
   review round, a fix or a merge of the default branch with conflicts resolved by hand, runs
   the tail's review again on the commits after the reviewed head before `merge`. A plain
   update from the default branch with no conflict does not.

   **A stage run** is an ordinary oneshot run in the stage's checkout. A migration or data
   shape its plan names is settled by the approved spec, even one that does more than add, and
   gets the tail's **Migration checks**; one its plan does not name goes on when it only adds,
   per step 3, and is a hard stop otherwise. It has its own
   `.oner/NNN-slug/oneshot.md`, with `Lane. feature` and one more line,
   `Series. <program folder> stage <id>`. Copy the program's spec.md into its folder, and
   write its plan.md from the program plan's `Planned at.` line, its Done when, its
   Decisions, and this stage's tasks alone, so its `implement` builds this stage, ticks only
   this copy, and checks what earlier stages changed under its tasks. Tick Ground
   and gate and Spec as `skip: approved program <folder>, stage <id>`, then work Split the
   work, Pin, Build, and the tail through Ship. Its Verify step also writes the stage's
   production check from the stage's Verify into the program's `release/`, runs it against
   production as it is, and logs that it fails there, or why no read-only check can see
   the stage. Its Report is a status note in the message
   that carries the next tool call, because the series goes on. An open pull request
   finishes the stage run. It does not finish the stage. A stage run whose brief carries a
   tracker sub-issue writes it per **Layers** in `issue-tracker` until its pull request opens,
   and never after. A `fix-forward` run of a stage with a sub-issue writes no issue: its brief
   says so, and its `Issue.` line reads `none (the coordinator writes <sub-issue>)`.

   **What a stage creates for its checks, it removes.** A local database, a container, a
   bucket, or a temporary directory a stage run makes to test or rehearse is named with the
   stage id, such as `<app>_<stage>_<purpose>`, and listed in the run log's **Checks** with
   the command that removes it. The run removes each one before Ship, and the coordinator
   checks that none is left when the stage is done. One that a later stage needs, such as a
   template a script reads, stays and goes into the series log's **Now** with the stage that
   needs it.

   **Parallel stages.** Independent stages can run together. Bind each launch before running
   `next` to admit another worker. Each stage has its own background delegate on its
   executor. Its brief opens with the instruction to load `oneshot` and read **A stage
   run** in `lanes/series.md`, then holds the program folder's absolute path, the stage id, its
   branch and checkout, the decision lines that bear on the stage as text (the series log's
   **Gate** and `decided:` lines, and the board's **Decisions** lines that cover the program),
   the rule that it runs the stage run above through Ship and never
   touches `program.json`, merges, or deploys, the rule that a question at one of the
   hard stops, or the failing cases of a QA pass still `Not approve` at Ship, comes back
   unanswered in its summary, the rule that it removes what it
   creates for its checks, the rule that it writes the stage's production check, and the
   check that proves it: an open pull request whose checks are running, or that summary. The
   coordinator puts either to the user, per
   **Waiting**, and does not settle it for the delegate. `next` prints no more `start` actions
   than the available slots and the program cap allow. Merges, deploys, and
   production checks go one stage at a time whatever else runs, and `next` holds the rest.
   A stage built beside another is
   brought up to date before its merge, so its checks run again on the new head. When the
   user named a model for this run, pass it as each delegate's `model`, and leave
   `config.json` and the agent definitions as they are.

   **Waiting.** The series waits, with `series.mjs wait <reason> "<pending action>"`, in these
   cases and no others. Every question to the user after the gate runs `wait` first, a
   question asked through the host's question tool included. A wait about one stage takes
   `--stage <id>`: only that stage and the stages after it wait, so run `next` again, hand
   the other stages' work to background delegates, then ask and end the turn. Their
   delegates, and a `next --wait` where the host runs it in the background, wake the
   session. Where `next --wait` runs in the foreground, it waits until the user has answered. A wait without `--stage`, such as a lost login, holds the whole
   program. The program reads `waiting` once no stage can act without the user:
   - A login expired, for `gh`, `git`, or a production command. `series.mjs` sets this
     itself and exits 3. When a step of your own hits it, run `wait auth` with the exact
     command that failed. Ask the user to restore access. Never skip the provider or the
     check instead.
   - The host refused an action the authorization covers, such as an auto-mode denial of an
     operator credential: `wait permission` with the exact action and the allow rule that
     would let it through. Ask the user to add the rule or run the step themselves. Never
     route around the refusal with another tool.
   - A decision the approved program did not settle: the code contradicts the spec, a gate
     decision turns out wrong, or a stop-list item comes up outside what the spec sets. Ask, and
     change nothing in the contract to keep the series moving.
   - A review only a person can give, or an `ask` from `next`.

   Before the turn ends, the stage's run log and `program.json` both hold what is done.
   Once the user answers, run `series.mjs resume --stage <id>` for the stage the answer is
   about, or plain `resume` for a wait of the whole program or when one stage waits, and then
   `next`, before repeating any action. `next` reads GitHub and production first, so a merge
   that went through before the wait is recorded, not run twice. Time spent waiting does not
   count against a release's timeout. An answer moves only the stage the question named:
   - The user repaired a failed stage outside the series, by a redeploy or a migration
     applied per the rollback policy: `resume --recheck <stage>`, and production is read
     again.
   - The user chose a fix forward for a failed stage: `resume --stage <stage>`, then cut the branch
     the question named. `next` takes it up.
   - The user accepts a merge at a head the series did not verify: `resume --recheck
     <stage>`, and the merge is recorded as accepted by the user. A recheck given for any
     other question lapses on the next pass.

   **Changing the plan.** A stage that grows while it is built is not split, per step 1.
   When the user revises the program while it runs, rewrite `spec.md` and `plan.md` in the
   program folder, write the full list of stages that should remain pending to a file, in the shape of
   `program.json`'s `stages`, and run `series.mjs amend --stages <file> --approval "<the
   user's words, verbatim>"`. Pass `--drop <id>` for each pending stage the user approved removing.
   When the user's own message asks for the new stage, that message
   is the approval: amend without asking, and show the new stage map in a status note. Ask
   first only when the change alters a started stage or a gate decision, drops data, touches
   payments, or reaches one of `oneshot`'s hard stops, which the first authorization never
   named: pause with `wait decision`, show the new stage map with one line per stage, as at
   the gate, ask the approval and the release of the new stages as one question, and amend with
   that answer, then `resume`. `amend` keeps every started stage as it is and refuses a field
   only `series.mjs` writes, so an approved change to a started stage goes to a fresh delegate
   with the whole scope, per step 5. A migration or a stored shape for a started stage goes
   into a new stage instead, which declares `migrations` and `serial`, except an additive one the
   stage run finds itself, per step 3. Release commands change the same way, with
   `--release <file>`.

   **Work outside the series.** The repository keeps moving while a series runs. The user's
   own pull requests and side fixes land on the default branch, and `next` brings each stage
   up to date with an `update`. A side pull request this session merges waits until no stage
   is between its merge and its verification, so a production check reads one change at a
   time. When one changes what a done stage shipped, add a line to the series log's
   **Assumptions** naming the stage and the pull request.

   **Failure.** A red check, a failed migration, a production that still runs an older
   commit, and a check that does not pass before the timeout all leave the stage open. A
   check that cannot decide counts as not passed. `next` turns a failed production check
   into `fix-forward`, at most twice per stage. A deploy that never picked up the merge is a
   pipeline problem, not a code one, so it asks, and so do a failed migration, a third
   failure, and a required check that was skipped, since nothing in the series will run it. A 401 from a production check is a failed check. Only a command-line login that
   is gone counts as a lost login. No down migration and no destructive rollback runs on its own. When
   the series asks, offer the project's own rollback policy, from its docs or `AGENTS.md`.

   **Cleanup.** `next` copies each open stage's run folder into the program folder's
   `stages/<id>/` on every pass, and once more when the stage closes, so `cleanup` removes
   only its worktree and dev servers. Never delete the program folder. `dev-tidy` leaves the
   worktrees and branches of every stage not yet done.

   **The series log is the handoff.** The series may stop at any point and continue in
   another session, on another agent. The program folder holds everything it needs:
   `program.json` for the state, `spec.md` and `plan.md` for the contract, `release/` for
   the tools, `stages/` for every stage run, and `oneshot.md` for the rest. Keep a `## Now`
   section in that `oneshot.md`, rewritten at every stage transition and before every turn
   that waits:
   - each stage in progress, its branch, worktree, pull request, and the action `next` last
     printed, and its live delegate with the delegate's id on the host and the checkout's
     head commit;
   - everything the series depends on outside the folder: a credential store item, an allow
     rule, an operator tool and the path it runs from, a local database or container;
   - what the next coordinator reads first, in order.

   No separate handoff file. A new coordinator, on any host, reads `## Now`, then runs `next`.
   If `next` prints a launch for a stage whose delegate the host still shows, bind that
   delegate to the printed attempt. After a resume or in a new session, a `build` stage gets
   a fresh delegate with the same brief and any answer to the stage's wait if the host shows
   its delegate ended, or if the host cannot show it and the checkout's head and
   run log are unchanged since `## Now` was written. The stage run resumes from its own log per
   **Resume before you open** in the skill. When the checkout changed and the host cannot show
   its delegate, write the head and log state seen into `## Now`, and the next resume or
   session that finds both unchanged since that write starts the fresh delegate.
   Where the host can start a new session, hand off after every stage that `next` records as
   done, never in the middle of one, so no coordinator carries more than one stage's context.
6. **Report.** `series.mjs report` exits 0 only when every stage is done with its evidence.
   Paste its output into the series log's **Checks**, because it holds each stage's merge
   commit, the commit production ran, and when it was verified. Then set the series log's
   `Status. done` and report per the skill's Report section, with one line per stage in place
   of the single link: what it changed for the people who use the product, with its pull
   request as a link. Commits and verification times stay in **Checks**; a stage production
   did not verify says so. A series that stops short reports the same lines, and each open
   stage says in plain words what it waits on.
