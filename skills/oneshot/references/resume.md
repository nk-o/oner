# Resuming and taking over

- **A stopped run, one on another branch, or one whose folder is gone**, finished or not, is in
  `{{skills_dir}}/oneshot/workspace.mjs list --all`, and `workspace.mjs resume --task <id>`
  brings it back into this checkout. A stopped log stays stopped, so run
  `run.mjs status running --log <its path>` before `next`.
- **A log with a `Program.` line** is in its **Release** step: continue that program with
  `--program`.
- **A log with an `Auto.` line** finishes under [its original unattended terms](legacy-auto.md).
- **A log with a `Lead.` line** belongs to `lead`: take it over per **Taking a series over** in
  `{{skills_dir}}/lead/SKILL.md`.
- **An open series the hook names**, when the task is that series: read `## Now` in its series
  log and follow [`lanes/series.md`](../lanes/series.md) from step 5.

## An improve-code plan

A task that names a folder in the project state directory whose plan.md has a `Source.
improve-code` line takes the lane its `Lane.` line names. Move its files from that folder into the run folder and delete the source. In the project state directory’s `improve-code.md`, put this branch on each **Planned** line that names the folder, and take
those lines out if the run ends stopped. Copy the plan's **Decisions** into **Gate**; the gate
step posts its screen and asks only the stop-list items they leave open. In the feature lane,
skip **Ground and gate** and **Spec** as `approved improve-code plan <path>` and build the moved
plan.md. In the fix, refactor, and perf lanes, the lane's own steps build plan.md's tasks, and
still reproduce, pin, or measure as they always do.
