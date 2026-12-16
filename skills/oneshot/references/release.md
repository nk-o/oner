# Releasing a ready run

For the tail's **Release** step, once its conditions hold and the pull request is ready.

1. Find the release facts per **The facts** in the [production
   reference](production.md). They are found, never asked.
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
