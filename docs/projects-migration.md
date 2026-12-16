# Move existing work to Projects

Run this once from the Oner source checkout containing `bin/migrate-projects.mjs`. The converter moves the personal workspace and each connected team's legacy `products/` to `projects/work/`. The personal pilot, staged catalog, drafts, roster and explicit writer files stay on the device. A former default-team writer whose name came from the personal roster confirms their display name on their first shared write if there is no explicit writer file for that connection.

Team links to items and attachments are relative to the team that owns the record. The Projects view resolves them using the reader's connection. Personal item links use the personal store unless the original target is known to be in a team. For personal attachments and embedded media, a local copy takes precedence. If the file exists only in team Git, the converter records the original default team scope only when a catalog record under an accessible project references the tracked file. The converter keeps the original UUIDs, including IDs repeated across separate workspaces, and keeps personal and team copies independent. It preserves attachments, file names and work records. Inside the recognized record JSON, it rewrites old Oner links and records the scope of private edits attached to shared records. It saves the original default connection and pilot filing in personal `imports.json` when the legacy data establishes them.

## Cutover

Coordinate a maintenance window with the team. Stop the old panel and pause team sync and writers on all clients until verification finishes. Prepare each connected team clone so its current branch, tracking ref and remote branch agree and its worktree is clean. This includes ignored files. Keep the approved workspace config and Git credentials in place. The same team branch must have one configured worktree on the machine performing the cutover.

Run the following from the upgraded source checkout. Set `panel_url` to the address reported by the running panel before stopping it. Repeat `--panel-url` for each earlier address that belonged to an Oner panel. Use the same addresses for the dry run and the checkpoint. `workspaceRoot()` resolves the installed workspace using the same rules as the panel. Keep the checkpoint outside the workspace on the same filesystem and accessible only to the account running the transfer.

```sh
workspace=$(node --input-type=module -e 'import { workspaceRoot } from "./panel/workspace.mjs"; console.log(workspaceRoot())')
panel_url=http://127.0.0.1:4719
node bin/migrate-projects.mjs --workspace "$workspace" --dry-run --panel-url "$panel_url"
```

The dry run is also the default when no action flag is provided. It reads workspace files and remote refs and checks the proposed conversion without writing workspace files, Git refs or a checkpoint. An empty install or a connected clone with no legacy work requires no move.

Run these commands in order. Proceed to each command once the previous command succeeds. Keep the printed checkpoint path private so it can be reused after a restart.

```sh
umask 077
cutover=$(mktemp -d "$(dirname "$workspace")/.oner-projects-cutover.XXXXXXXX")
checkpoint="$cutover/checkpoint"
printf '%s\n' "$checkpoint"
node bin/migrate-projects.mjs --workspace "$workspace" --checkpoint "$checkpoint" --panel-url "$panel_url"
node bin/migrate-projects.mjs --workspace "$workspace" --apply "$checkpoint"
node bin/migrate-projects.mjs --workspace "$workspace" --verify "$checkpoint"
```

The checkpoint holds the original and prepared project stores, their SHA-256 fingerprints, and the original team commit IDs. Apply checks the originals before publishing one fast-forward commit on each affected private branch. It checks which commit the server advertises before each push. It fast-forwards the checked-out clone after confirmation and then installs the personal store. Verification checks the file names, digests and Git trees against the checkpoint and confirms the result on each team remote. The team project definitions and per-project local run state remain in place.

After `--verify` succeeds, start the upgraded panel using the normal release procedure. Open a personal item and a team item through Projects, open an attachment from each scope, and check a known private edit. The coordinator can now resume writers. Keep the protected checkpoint until the release checks pass. It contains actual personal and private team data. Keep it out of Git, shared logs and support attachments.

## Resume after interruption

Keep writers paused and reuse the checkpoint printed during cutover. The same command recognizes a published migration commit and an installed personal destination. This also covers a push that succeeded before the connection dropped. An apply can recover its own team sync lock if the process that held it has exited.

```sh
node bin/migrate-projects.mjs --workspace "$workspace" --apply "$checkpoint"
node bin/migrate-projects.mjs --workspace "$workspace" --verify "$checkpoint"
```

If a branch, worktree, connection or file changed after the checkpoint, preserve both copies and stop the cutover. Resolve the specific change while preserving incoming work. For a failed checkpoint before apply, repeat the dry run and create a fresh checkpoint from the reconciled sources. If apply already published a commit, identify the affected branch using the checkpoint before deciding whether to keep the conversion or revert it. Creating a second checkpoint during partial apply loses the common baseline for verification.

If Git was interrupted while updating a team checkout and the clone is dirty, keep the full clone for inspection. After confirming that the remote still points to either the recorded base or migration commit, restore a clean clone of that branch at the configured location and run apply again with the same checkpoint. Keep the enclosing team folder, which contains pending operations and connection settings.

## Roll back a completed cutover

Keep writers paused and first run `--verify` against the original checkpoint. The following recovery applies to the just-verified state, before new work was saved in Projects. Preserve the checkpoint and quarantine any newer state for separate reconciliation if verification reports a difference.

For each team that has a `candidate` file in the checkpoint, run this from a shell where `workspace` and `checkpoint` are set. Set `name` to the connection being reverted, using `default` for the default workspace. Check the original tip shown in the private manifest if any command fails. A revert adds one recovery commit without rewriting branch history.

```sh
(
  set -eu
  name=default
  if [ "$name" = default ]; then
    repo="$workspace/team/repo"
  else
    repo="$workspace/teams/$name/repo"
  fi
  candidate=$(cat "$checkpoint/team-$name/candidate")
  branch=$(git -C "$repo" branch --show-current)
  remote_tip=$(git -C "$repo" ls-remote --refs origin "refs/heads/$branch" | cut -f1)
  test "$remote_tip" = "$candidate"
  test "$(git -C "$repo" rev-parse HEAD)" = "$candidate"
  test -z "$(git -C "$repo" status --porcelain --ignored)"
  git -C "$repo" revert --no-edit "$candidate"
  git -C "$repo" push origin "HEAD:refs/heads/$branch"
  test "$(git -C "$repo" ls-remote --refs origin "refs/heads/$branch" | cut -f1)" = "$(git -C "$repo" rev-parse HEAD)"
)
```

For a completed personal move, the original directory is `local-retired` inside the checkpoint. Move the converted copy aside and put the original back. The separate `local-before` checkpoint remains available even after this recovery.

```sh
(
  set -eu
  test -d "$checkpoint/local-retired"
  test ! -e "$checkpoint/local-rolled-back"
  test ! -e "$workspace/products"
  test -d "$workspace/projects/work"
  mv "$workspace/projects/work" "$checkpoint/local-rolled-back"
  mv "$checkpoint/local-retired" "$workspace/products"
)
```

Use the previous Oner version only after all required restores are confirmed. If the second personal rename was interrupted, `products/` is missing and the converted copy is already at `local-rolled-back`. With writers still stopped, run `mv "$checkpoint/local-retired" "$workspace/products"` after confirming the original directory is present and `products/` is still absent.
