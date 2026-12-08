### Shared tail

Every lane that writes code ends here, after its own steps. The scope of everything below is
what this run wrote: the branch's diff for a feature or a fix, and the commits since **Base** in
the run log for a review.

- **Clean the diff.** Read the whole diff once, the delegates' parts included, against
  [`deslop`'s criteria](../../deslop/criteria.md), scoped to the diff. When `deslop` is turned
  off and that file is missing, read **Editing**, **Shaping code**, and **Verifying** in
  `AGENTS.md` instead, and leave what they do not settle as it is.
  Remove what the criteria name in every kind, with the proof each kind asks for, plus options
  nothing uses and edits outside the task. Record consequential coverage gaps as findings.
  An item they mark `DECIDE` stays as it is and goes into the report. Give the comments to a
  subagent when you wrote them. A relaxed gate, a behavior
  change, and a workaround whose cause the change could reach are findings for the steps
  below, not cleanups. A second change a user would notice is a follow-up for the report, per
  **Commits and pull requests** in `AGENTS.md`.
- **Green.** Run `green-repo`. Paste what it printed into the run log's **Checks**. A
  pre-existing failure is reported, not fixed inside this run. It counts as pre-existing only
  when it also fails on **Base**; log how you showed that. Then commit what Clean the diff,
  Green, and the lane's own steps left uncommitted, so the review, the first shortstat, and the
  **Round 2 base** below all start from a commit.
- **Verify against the running product.** No check in this step fixes what it finds, except a
  migration below that does not apply or takes a used version number. A row that did not hold and a defect a review shows are
  findings for Resolve, and every result goes into the run log's **Checks**. Verify what the gate promised, on the
  surface a user would touch, not on a proxy: the acceptance criteria for a feature, the
  reproduction from step 1 for a fix, the causes from step 1 for a refine, the measurement for a perf change, the failing input each `FIX` named for a
  review. When the repository has a project skill named `verify-<app>` under
  `.claude/skills/`, drive the surface through its CLI with `--out` set to the run folder's
  `media/`, and add a command it lacks to the CLI rather than writing a one-off script. Without
  one, save screenshots and recordings as files in `media/` through the project's own
  end-to-end harness, or a Playwright script (`page.screenshot({ path })` for a still,
  `recordVideo` on the browser context for a recording). Failing-then-passing output is pasted
  verbatim where there is one. The screenshots that match a Before, at the same viewport and
  with the same data, are the pull request's After. A feature with nothing to compare against
  ships its screenshot of what is new. Inconclusive is not a pass, and neither is the suite
  going green. A unit test shows branch behavior, not the absence of the bug.

  When the change adds or alters server code that a build bundles, a background job or
  workflow, an RPC, or a migration, also run that path once from the production build against
  the local stack, on top of the `verify-<app>` checks, which run on the dev server. Seed it
  with the most data the project's `verify-<app>` **Seed** section can put in front of it, log
  the count, and revert the seed after. A build that exits 0 says nothing about what it does
  when it runs. When the change adds
  or alters anything with states, timers, retries, or two writers to one record, run
  `model-check` on it with the properties the lane picked, since a state a user can enter and
  never leave, or a second click while a timer runs, passes every unit test.

  **Migration checks.** A migration or stored shape *only adds* when it is a new table, a new
  column that is nullable or has a constant default, a non-unique index built without blocking
  writes where the database can, or a new optional field in a stored record. A unique index, a
  foreign key, a check or other constraint on existing rows, an existing column made required, a
  rename, a type change, or a rewrite of rows does more than add, and is on the stop list in
  **Decisions** in `AGENTS.md`. When the change carries a migration or adds to a stored data
  shape, run these in a scratch worktree (`git worktree add`, removed after), so the branch's own
  checkout stays as it is, and paste each result into **Checks** with the head it ran on:
  1. It applies cleanly to existing rows. Build a scratch database by replaying, in version
     order through the project's own migration tool, every migration on the default branch,
     seed it per the project's `verify-<app>` **Seed** section where it has one, then apply
     this change's migrations.
  2. The code production runs works on that database. Find that commit the way **The release**
     in `series.md` does; when nothing prints it, take the default branch's head and log
     `Attention. Production commit unknown, checked the default branch`. Run its tests and its
     writes to each table or record the change touches, inserts included, against the
     database from check 1. A stored shape with no migration file gets its own scratch store
     and this check alone: this change's code writes a record with the new field, then that
     commit's code reads it and writes it back, and the field is still there.
  3. No open pull request clashes with it. List them with `gh pr list --state open --limit
     1000`, and read each one's migration files with `gh api repos/<owner>/<repo>/pulls/<number>/files
     --paginate`, this one left out. One that takes the same version number, or renames, drops,
     or alters a table or field this change touches, is logged as `Attention. Clashes with
     #<number>`, not a stop: whichever merges second meets it in its own checks at merge time.

  A migration of this change that does not apply, or a version number the default branch
  already took or passed, is renumbered or fixed and checked again. Old code that breaks on it, a default-branch
  change that cannot be reconciled with it, and a check that cannot run are hard stops. The
  checks hold for one head: run them again on the exact head right before it merges, wherever
  the merge happens (**Release**, a series `merge` action, or `pr-wait`'s merge), whenever
  **Checks** names another head or the default branch moved since.

  Then, where the lane took a pin, re-run it, and run `check` on every feature
  `list --affected <Base>` names, or `check --all` when it prints `unmapped` files. When the
  change adds, moves, or removes something a user reaches, update `features.json` in the same
  diff first and run `map`. Name which features you
  ran. New behavior working says nothing about old behavior still working, and the regression
  lands in the caller the change had no reason to touch. Where the scenario is yours to pick, pick it before the edit and take the hardest one
  the surface admits rather than the one that shows the change working. A pin that moved is a
  finding for the steps below, and the run does not ship until it is back or the move is
  recorded under **Assumptions** as intended.

- **Break it.** Run `break-ui` on each screen and `break-api` on each endpoint, job, or command the
  change reaches that a user or a caller touches, with the cases the lane picked before the
  edit, or with cases taken from the boundary in **Base** when the lane picked none. Size it to
  the change. A one-line fix gets the one or two cases beside its reproduction.
- **QA pass.** When the diff touches anything a screen in this repository renders (markup,
  styles, copy, a component, or the data such a screen shows), a reader who did not write the
  change runs the test plan. A skip names the files that show no screen here changed;
  "designed in a prototype" or "checked by the author" is not a skip. The plan is the cases the lane picked before the edit
  (feature lane step 4, the fix lane's reproduction, the refine lane's causes) and the acceptance criteria. Where the host
  has subagents, the reader is `oneshot-qa`, a fresh delegate on the `light` tier of this
  session's executor in `{{skills_dir}}/lead/executors.md`, else on the host's smallest model.
  Without subagents it is a separate pass that follows the `oneshot-qa` definition in
  `{{agents_dir}}/` with only
  the brief's inputs. Its brief holds only the test plan, the screen's element list where plan.md has
  one, **Base** and the head, how to start the app (the `verify-<app>` skill where the repository
  has one), the widths the user named or sent
  screenshots at, the reference **Look first** in `design-review` names, the run folder's
  `media/`, and the places to cover beyond the fixtures: a page of the kind users have, with
  long text, a scrollbar, and real media, every example or page that renders the changed
  component, and each platform version the project supports where the change behaves
  differently. List them for it, because it does not read the code first. A `pre-existing` defect it returns goes into the run log as one sentence, per
  **Editing** in `AGENTS.md`. A `Not approve` is a finding for Resolve, which runs the whole
  test plan once more on the head after its fixes.
- **Look at it as the owner would.** With the same skip rule as the QA pass, run `design-review`
  on the rendered UI with the QA captures, and step 4 of `design-context` on every element the
  change reworked: each other place the same element renders is changed together or named with
  its reason. Compare spacing, alignment, and states with the Before and with the neighbouring
  screens, not only with the plan. What it finds is a finding for Resolve, as in Verify.
- **Check against the request.** Reread what the run was asked for: the user's words in
  **Requests**, the brief, and the plan or findings the user approved (a spec, a series stage,
  the review lane's findings). For each ask, name the capture, output, or file that shows it
  delivered, and make it a finding for Resolve when nothing does. Then list every change a user
  would notice that none of those names, such as an effect redone another way or a layout that
  spread to a page nobody named. A duplicate that step 4 of `design-context` brought in belongs
  to the change. Revert the rest and commit, unless a `decided:` line under **Assumptions**
  gives its reason.
- **Cross the boundary if the change does.** When the change reaches a wire format, a stored
  column another service reads, a pinned library's internals, or a file another language
  parses, run `blast-radius` on that path and paste its result into the run log's **Checks**.
  Grep stops at the boundary and the trace becomes a guess without it.
- **Review.** Each reviewer works independently from the diff. Wait for the reviews before
  sharing findings or making fixes.
  Set the round's scope and select the external reviewers using [Review coverage](../references/review-coverage.md).
  1. Start the ready external reviewers once in the background, by the script per
     **Reaching the other skills**. Where `oneshot-reviewer` is unavailable, do step 2 inline
     first, then start them here. Record each configured reviewer's outcome and any reason
     it did not run or finish. In T3 Code, follow the
     [background work reference](../references/t3-code.md#background-work) before ending the turn.
  2. Run `prod-review` on this session's model. Run `oneshot-reviewer` in the foreground per
     **Delegating** in `AGENTS.md` when available. Its brief carries the run log's
     **Assumptions** and the results the verification steps above already have (`break-ui`,
     `break-api`, `model-check`, `blast-radius`), each with the head it ran on, so it reads them instead of running them a
     second time. Where `oneshot-reviewer` is unavailable, `prod-review` runs
     inline and returns an **Attention** line for each assumption it would have decided
     differently or whose evidence is thin.

  Size the review to the change. A two-line fix gets a short, confident review, not a fan-out.
  Merge every voice, `prod-review` included, into one numbered sequence before acting, per
  **Reading the result** in `external-review`.

  Settle any deferred reviewer before collecting all reports for Resolve. If a report
  arrives after the fixes, verify its findings against HEAD with `resolve-review`. A defect
  already gone is `STALE`. The late report does not cover the fixes, so **Round two** still
  applies.

  The wait ends when the script exits, because the script stops each external voice at its
  deadline. A voice listed as `timeout` is an incomplete review, never a clean one: its
  partial file joins the merged list like any other, the run log's **Review** names the voice
  as timed out, and the run goes on with the voices that finished. It is not run again in this
  round.
- **Resolve.** Run `resolve-review` on the merged list. Its `DECIDE` verdict is not available
  here: the spec, the plan, or the gate pins the behavior, or the decision is taken and logged
  under **Assumptions**, or it narrows a behavior that already works and stays out per
  **Decisions after the gate** in `oneshot`, or it is on the stop list in **Decisions** in
  `AGENTS.md` and the run pauses, or under **Away** leaves it as that paragraph says. Its own
  `prod-review` of the fixes runs only for a fix past a few lines when round two below will
  skip. Re-run
  `green-repo` after the fixes, then commit them. A fix that changes what an After capture
  shows takes that capture again on the new head, so the pull request and the report show what
  ships. When a **QA pass** `Not approve` was among the findings, run the QA pass once more on
  the committed head. That is its last run.

  Put `git diff <Base>...HEAD --shortstat` into the run log's **Review** before the fixes and
  again after their commit, write `Round 2 base. <the sha HEAD was at before the fixes>` beside
  it, and name the finding number each added block closes. The review is there to
  catch what the change broke, not to grow it, so a total that went up is reported with the
  findings that paid for it. Hardening against a case the boundary does not admit is what makes
  it go up.
- **Round two.** When `git diff <Round 2 base>..HEAD --shortstat` counts more than 20 changed
  lines, insertions and deletions together, or the fixes touch access control, stored data, or
  concurrency, review the fix commits alone and resolve again, scoped with `--base` set to the
  logged **Round 2 base**. Smaller fixes rest on the checks Resolve re-ran, and the run log says
  `round two: skip, <that shortstat>`. Stop after round two, with two
  exceptions, each worth one more round on the newest fixes and no more. Round two's own fixes
  introduced a regression, or a `FIX` in security, access control, data loss, or concurrency is
  still open with an input that shows it. Record each round in the run log's **Review**.
- **Ship.** When the QA pass's last run still returns `Not approve` and **Gate** quotes no
  acceptance of those cases, push the branch, open no pull request, `run.mjs status waiting`,
  report the failing cases with their captures, and end the turn. An answer that accepts them
  is quoted in **Gate**, and this step runs again. In a series stage, the stage run returns them
  unanswered in its summary, and the coordinator runs `series.mjs wait review "<the failing
  cases>" --stage <id>` per **Waiting** in `series.md`. Otherwise run `pr`, push the
  branch, and open the PR using `pr`'s instructions for the active client, its attach step for
  the captures included. When the branch already has a pull request, push to it, follow the same client's linking
  instructions, and edit the description only if the change made it wrong. When the
  run log names an issue, update it for the open pull request per the `issue-tracker` skill. Do
  not merge, and do not run `wt finish`.
- **Watch.** Run `pr-wait` on the pull request until it is ready. Each fix it pushes runs
  `green-repo` first, and a `DECIDE` from a comment follows the **Resolve** rule above. Before
  ending a turn to wait for the client's watcher, `run.mjs status waiting`, and `status running`
  when an event or a wake arrives. In a series stage, skip this step:
  the series takes the PR from here, per [`series.md`](series.md).
- **Release.** This install's release setting is `{{oneshot_release}}`. For a resumed `Auto.` run, apply
  [its original release terms](../references/legacy-auto.md). Otherwise the lane must be fix,
  refine, feature, refactor, or perf, so the pull request is this run's own, and one of these must hold,
  read from the run log: **Gate** quotes the user's standing consent to merge or release this
  run, per **Standing consent** in the skill, and nothing the user said after it, such as an
  answer that stops at the pull request, takes it back, whatever the `Outcome.` line reads; or
  the setting
  is `production` and the `Outcome.` line reads `nothing to settle`, `answered`, or `approved
  <path>`, in a feature as in a fix. Without that consent, `away` and `pull request only` never
  release under the setting. Otherwise skip it with the condition that failed. A series stage
  skips it, because the series releases every stage itself, and so does the plan lane.

  When **Watch** reports the pull request ready:

  1. Find the release facts per **The release** in step 3 of [`series.md`](series.md). They are
     found, never asked. Run each command once against production and paste what it printed
     into **Checks**.
  2. When a command prints the commit production runs, release as a one-stage series. Take the
     next free `NNN` in the primary checkout's `.oner/` (the first entry of `git worktree
     list`), and write there a `program.json` per step 4 of `series.md`. Its `authorization` is
     the existing `Auto.` line for a legacy run, the user's words from **Gate** where their
     consent let the step run, and otherwise `oneshot.release: production`. `release` holds the facts, and the one stage has this run's
     branch as its `branch` and `migrations` set when the change carries one. Add a series log
     `oneshot.md` beside it with a `## Now` section, and write the folder's path into this
     run's log as `Program. <path>`. Pass `--program <path>` to every `series.mjs` call, because
     another series may be open in the same checkout. This run's log is the stage run, which
     `series.mjs` finds by its `Branch.` line. Then follow `series.md` from step 5. Leave the
     `cleanup` action for the worktree this session runs in. Before any turn that waits, run
     `run.mjs status waiting` as well as `series.mjs wait`.
  3. When nothing tells which commit production runs, follow [Merge](../../pr-wait/references/release.md#merge-only-when-the-task-says-so)
     with the repository's merge method, check the result, and run only the **Deploy** paragraph of
     [After a merge](../../pr-wait/references/release.md#after-a-merge), because its production check cannot tell this deploy from
     the last one and its clean up would delete this run log. Log `Attention. Production not
     verified: <why>` under **Assumptions**, with the deploy's result beside it.

  Tick **Release** once `series.mjs report --program <path>` exits 0, or once step 3's deploy
  watch exits 0. A deploy still pending leaves **Release** open, and a failed one goes to
  **A broken release** in the [release reference](../../pr-wait/references/release.md#after-a-merge).
  The hard stops still stop here.
- **Report** per the skill's Report section.
