# WordPress wp-env

WordPress is optional. Its runtime directory and Docker metadata identify stacks; the npm
wp-env command need not be installed. Existing checkout paths preserve data in normal cleanup.
Docker images and build cache are covered by [Docker](docker.md).

To reduce memory without deleting databases or uploads, preview
`dev-tidy --stop-wp-env --skip-git --skip-turbo --skip-docker --kept`.
Stop mode requires project roots for bind ownership; use --root for projects elsewhere.
It checks every bind mount, activity, open runs and --keep again before each stop. Runtime
WordPress/PHPUnit Git clones are not source project roots. Orphan stacks stay in stop mode.

Only when the user explicitly discards all wp-env local data, preview the standalone
`dev-tidy --purge-wp-env`, then add --yes. It discards databases and uploads in retained and
orphan stacks, even without surviving compose files. Resources shared with unrelated containers
stay. Explicit foreign labels and compose locations override matching names.

A private engine-bound journal preserves ownership across partial failure. Retry against the
same engine. After an intentional engine replacement, remove the old journal before previewing
again. Never schedule purge. Read [the command reference](../dev-tidy.md) for exact mode conflicts.

## Archived volumes on OrbStack

When the user authorizes a local archive, inventory detached WordPress Compose volumes by role.
The `mysql-test` and `mysql` roles hold test and development databases. Keep running and stopped
container references, foreign labels, and ambiguous ownership outside the plan. Export each
selected volume with `orbctl docker volume export` into a private directory. Record volume
identity, Compose labels and archive checksum, and check the archive against the source volume.
Restore a sample into a temporary volume with `orbctl docker volume import` before removing any
originals. Verify file contents, ownership, permissions and Compose labels. Recheck the archive,
source identity and Docker references before removing any approved original.

If OrbStack cannot import directly from the archive directory, copy the archive into a private
temporary directory under `/private/tmp` for the restore, then remove the temporary copy. Keep
the original archive for recovery. See [OrbStack volume export and import](https://docs.orbstack.dev/docker/file-sharing).
