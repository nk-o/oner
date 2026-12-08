### Feature lane

You own the design and the verdict on every diff. Whether the typing is yours or a delegate's
is your call, per **Delegating the work**.

1. **Ground and gate.** Run `brainstorm` on the task. Its phase 1 is the analysis, its phase 2
   is the gate. Copy the decisions the user answered into the run log's **Gate** section, the
   rest into **Assumptions**. When phase 1 shows the work needs more than one pull request, per
   **Decide the split** in [`series.md`](series.md), the run becomes a series: run
   `run.mjs lane series`, then `run.mjs done "Ground and gate" --skip "the series gate takes its
   place"`, and go on in that lane, whose gate takes the place of phase 2 here. After an
   interruption, repeat both: `lane` keeps what is ticked, and `done` refuses a step already
   ticked. Otherwise, if it exits
   *Staged* rather than *Settled*, this run covers stage one only: record the map in the run
   log, and say at the end that later stages need their own run. When the task names a folder
   under `specs/` that a plan lane wrote, its **Decisions** are the gate: copy them into **Gate**, skip this step and
   the next with `approved spec <path>`, and build that folder up to the first stage that
   opens with decisions brainstorm deferred; the report names that stage as the next run. When
   the first unbuilt stage is one of those, run this step as written on that stage instead,
   because its brainstorm is the gate. An edit steps 3 and 5 make to that tracked plan.md is
   committed before the build.
2. **Spec.** Run `spec` in unattended mode, into the folder step 1 of the skill created. It
   does not take a number of its own. Its two checkpoints become status notes that wait for
   nothing, because the decisions behind them were approved at step 1 of this lane.
3. **Split the work.** Decide it per **Delegating the work** in the skill, and log the line it asks for.
   When an answer changes a task's file list or a stage boundary, fix plan.md, because its file
   lists are what `implement` parallelizes on.
4. **Pin what must not change.** `brainstorm` listed the existing callers whose behavior this
   touches. Take each one and capture what it does today as a command you can re-run, from the
   code as it shipped, before the first edit. Paste it into the run log's **Checks**. Where the
   feature reaches nothing that already exists, write `n/a:` and why. This is the pin the
   refactor lane opens with, and the Verify step in [`tail.md`](tail.md) re-runs it. When the
   change touches a page that is live, the pin also lists the requests that page sends to other
   services from a fresh browser profile, such as the analytics collection request and the
   payment script, captured on production, aborting only the requests that report a visit so
   the capture counts none. A dev server often loads none of them and their loss shows no
   error, so Verify does not re-run this part. The release's production checks compare it after
   the deploy, and a run whose release does not names it in the report as not compared. A pin
   that ships as a test gets its own commit before the build, because `implement` starts only on a
   clean tree. A scratch pin lives in the run folder, which git ignores. In the same step, pick
   the worst cases for each surface the feature adds or changes, per steps 1 and 2 of
   `break-ui` for a screen or `break-api` for an endpoint, job, or command, and the properties
   per step 1 of `model-check` for each control or flow with states, and list them in **Checks**. A surface that does not exist yet takes its
   boundary from the spec and the data model it adds. Picked now, the cases come from what the
   product admits rather than from what the new code happens to handle. When the feature
   changes a screen a user already sees, save that screen now into the run folder's `media/`,
   at the viewport and with the data the Verify step will use, as the pull request's Before.
5. **Design the screen.** When the plan adds or reshapes a screen a user sees, load
   `frontend-design` and run its **Before the first edit** on each one, with the capture and
   worst cases from this lane's step 4. A user who declined prototypes declined the
   comparison, so this step still runs and settles the one recommended design. Write each screen's place, element
   list, fixtures, and duplicates into the plan.md task that builds it, with the duplicates'
   files in its file list, because that is what a delegate reads. Each duplicate's screen then
   gets what step 4 gives a changed screen: a pin and worst cases in **Checks** and a Before in
   `media/`. With no such screen, `skip: no UI`.
6. **Build.** Run `implement` in unattended mode on that folder. Silence in the plan is
   decided here and logged under **Assumptions** in the run log; a conflict with the spec and
   what the skill's contract stops on still stop. Delegate or not per **Delegating the work**, and review
   every diff you did not write before its checkbox is ticked. When the plan adds or reshapes
   UI a user sees, load `frontend-design` before the first UI edit, and tell a delegate that
   writes UI to load it too. The run log is what the report
   reads from.

Then [`tail.md`](tail.md).
