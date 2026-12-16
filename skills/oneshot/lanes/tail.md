### Shared tail

Every lane that writes code ends here, after its own steps. The scope of everything below is
what this run wrote: the branch's diff for a feature or a fix, and the commits since **Base** in
the run log for a review. The tail is done when what the gate promised is shown working where a
user touches it, one independent review left nothing open, and the pull request is ready or
released.

- **Clean the diff.** Read the whole diff once, the delegates' parts included, against
  [`deslop`'s criteria](../../deslop/criteria.md), scoped to the diff. When `deslop` is turned
  off and that file is missing, use **Editing** and **Verifying** in `AGENTS.md` instead. Remove
  what the criteria name, options nothing uses, and edits outside the task. An item they mark
  `DECIDE` stays and goes into the report. A relaxed gate, a behavior change, and a workaround
  whose cause the change could reach are findings for the review, not cleanups. A second change
  a user would notice is a follow-up for the report, per **Commits and pull requests** in
  `AGENTS.md`.
- **Green.** Run `green-repo` and paste what it printed into the run log's **Checks**. A
  failure counts as pre-existing only when it also fails on **Base**; log how you showed that,
  and report it rather than fix it here. Then commit what is still uncommitted, so the review
  and the **Round 2 base** below start from a commit.
- **Verify against the running product.** Show what the gate promised working on the surface a
  user would touch, not on a proxy: the acceptance criteria for a feature, the reproduction from
  step 1 for a fix, the causes from step 1 for a refine, the measurement for a perf change, the
  failing input each `FIX` named for a review. The suite going green, a unit test, or an
  inconclusive result is not this. Nothing found here is fixed here, except a migration below
  that does not apply or takes a used version number: what did not hold is a finding for
  Resolve, and every result goes into **Checks**.

  When the repository has a project skill named `verify-<app>` under `.claude/skills/`, drive
  the surface through its CLI with `--out` set to the run folder's `media/`, and add a command
  it lacks to the CLI rather than writing a one-off script. Without one, use the project's own
  end-to-end harness or a Playwright script. Failing-then-passing output is pasted where there
  is one. Screenshots that match a Before, at the same viewport and with the same data, are the
  pull request's After; a feature with nothing to compare against ships its screenshot of what
  is new.

  Then run the checks this change calls for, and name in **Checks** which ran and why the rest
  did not apply. Each catches what the others cannot:
  - Server code a build bundles, a background job or workflow, an RPC, or a migration: run that
    path once from the production build against the local stack, seeded with the most data the
    `verify-<app>` **Seed** section can put in front of it, logging the count and reverting the
    seed after. A build that exits 0 says nothing about what it does when it runs.
  - States, timers, retries, or two writers to one record: `model-check` with the properties
    the lane picked.
  - A screen, endpoint, job, or command a user or caller touches: `break-it` with
    the cases the lane picked before the edit, or cases taken from the boundary in **Base**.
    A one-line fix gets the one or two cases beside its reproduction.
  - A wire format, a stored column another service reads, a pinned library's internals, or a
    file another language parses: `blast-radius` on that path, since grep stops at the
    boundary.
  - Where the lane took a pin: re-run it, and run `check` on every feature `list --affected
    <Base>` names, or `check --all` when it prints `unmapped` files. When the change adds,
    moves, or removes something a user reaches, update `features.json` in the same diff first
    and run `map`. A pin that moved is a finding unless **Assumptions** records the move as
    intended, because the regression lands in the caller the change had no reason to touch.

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
  2. The code production runs works on that database. Find that commit with the command
     **The facts** in the [production reference](../references/production.md) finds; when nothing prints it, take the default branch's head and log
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

- **Review.** Apply [QA and review]({{target_dir}}/oner/session/checks.md) before launching
  any reader. Each works independently. Finish inline passes first, then start the remaining
  readers together. Wait for every result before acting on findings.
  1. The ready external reviewers, once, in the background, by the script per **Reaching the
     other skills**, with the round's scope and reviewers set by [Review
     coverage](../references/review-coverage.md). Record each configured reviewer's outcome and
     any reason it did not run or finish. In T3 Code, follow the [background work
     reference](../references/t3-code.md#background-work) before ending the turn.
  2. `oneshot-reviewer` running `prod-review`. Include **Assumptions** and the results
     **Verify** already has, each with the head it ran on.
  3. The QA pass, when the diff touches anything a screen in this repository renders (markup,
     styles, copy, a component, or the data such a screen shows). A skip names the files that
     show no screen changed; "checked by the author" is not a skip. The reader is
     `oneshot-qa`. Its brief holds the test plan (the cases the lane picked
     before the edit and the acceptance criteria), the screen's element list where plan.md has
     one, **Base** and the head, how to start the app, the widths the user named or sent
     screenshots at, the reference **Look first** in `design-review` names, the run folder's
     `media/`, and the places to cover beyond the fixtures: a page of the kind users have, with
     long text, a scrollbar, and real media, every page that renders the changed component, and
     each platform version where the change behaves differently. It runs the plan, then
     `design-review` on its captures and step 4 of `design-context` on every element the change
     reworked, comparing with the Before and the neighbouring screens.

  While they run, check the request yourself. Reread the user's words in **Requests**, the
  brief, and the plan or findings the user approved, and for each ask name the capture, output,
  or file that shows it delivered; an ask nothing shows is a finding. List every change a user
  would notice that none of those names, such as an effect redone another way or a layout that
  spread to a page nobody named. Revert it in Resolve, unless a `decided:` line under
  **Assumptions** gives its reason; a duplicate that step 4 of `design-context` brought in
  belongs to the change.

  Size the review to the change: a two-line fix gets a short, confident review, not a fan-out.
  Merge every voice into one numbered list per **Reading the result** in `external-review`. The
  wait ends when the script exits, since it stops each external voice at its deadline. A voice
  listed as `timeout` is an incomplete review, never a clean one: its partial file joins the
  list, **Review** names it as timed out, and it is not run again this round. A report that
  arrives after the fixes is checked against HEAD with `resolve-review`, where a defect already
  gone is `STALE`.
- **Resolve.** Run `resolve-review` on the merged list. Its `DECIDE` verdict is not available
  here: the spec, the plan, or the gate pins the behavior, or the decision is taken and logged
  under **Assumptions**, or it narrows a behavior that already works and stays out per
  **Decisions after the gate** in `oneshot`, or it is on the stop list in **Decisions** in
  `AGENTS.md` and the run pauses, or under **Away** leaves it as that paragraph says. Re-run
  `green-repo` after the fixes, then commit them. A fix that changes what an After capture
  shows takes that capture again on the new head. When QA returned `Not approve`, recheck the
  failed and affected cases once on the committed head. Keep the results of unaffected cases
  with their original head.

  Give each recheck the previous head, new head, named findings, failing inputs and expected
  results. Check the fixes and regressions they could introduce. Record unrelated discoveries
  separately as `LATER` per `issue-tracker`, unless evidence shows they block release.
  A failing required check or broken acceptance criterion still blocks release. Keep all
  required checks and independent review of the fix commits.

  Before the fixes, write `Round 2 base. <sha>` in **Review**. Review the fix commits alone,
  with `--base` set to that sha, when they touch access control, stored data, concurrency, or
  security, or add logic beyond a direct correction of a finding, because nobody else has read
  them. Otherwise log `round two: skip, <why>`. One more round after that only for a regression
  round two's fixes introduced, or a `FIX` in security, access control, data loss, or
  concurrency still open with an input that shows it. Record each round in **Review**.
- **Ship.** When the QA pass's last run still returns `Not approve` and **Gate** quotes no
  acceptance of those cases, push the branch, open no pull request, `run.mjs status waiting`,
  report the failing cases with their captures, and end the turn. An answer that accepts them
  is quoted in **Gate**, and this step runs again. In a series stage, the stage run returns them
  unanswered in its summary, and the coordinator runs `series.mjs wait review "<the failing
  cases>" --stage <id>` per **Waiting** in the production reference. Otherwise run `pr`, push the
  branch, and open the PR using `pr`'s instructions for the active client, its attach step for
  the captures included. When the branch already has a pull request, push to it, follow the same client's linking
  instructions, and edit the description only if the change made it wrong. A run log with a
  `Team task.` line reads the task and its issue again first, and finishes the task only per
  **Attempts and handoff** in [the team workspace](../references/team.md#attempts-and-handoff). When the
  run log names an issue, update it for the open pull request per the `issue-tracker` skill. Do
  not merge, and do not run `wt finish`. If no independent review completed and none is
  running, leave the pull request open. Return the blocker to the parent or user with the
  reason and the review needed on this head before release.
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

  1. Find the release facts per **The facts** in the [production
     reference](../references/production.md). They are found, never asked.
  2. When a command prints the commit production runs, release as a program of one stage, per
     that reference alone. Write its folder and `program.json` per **The program**: its
     `authorization` is the existing `Auto.` line for a legacy run, the user's words from
     **Gate** where their consent let the step run, and otherwise `oneshot.release:
     production`; `release` holds the facts; the one stage has this run's branch as its `branch`
     and `migrations` set when the change carries one. Write the folder's path into this run's
     log as `Program. <path>`, and pass `--program <path>` to every `series.mjs` call, because
     another program may be open in the same checkout. This run's log is the stage run, which
     `series.mjs` finds by its `Branch.` line. Then work **Driving it**. Leave the `cleanup`
     action for the worktree this session runs in. Before any turn that waits, run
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
