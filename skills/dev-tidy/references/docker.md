# Docker images and build cache

A Docker CLI without a reachable engine is blocked, not proof that no Docker data exists.
Use `docker system df` to measure, never while a dev-tidy preview runs, because that preview
then leaves out the build cache `--yes` prunes. Image virtual sizes share layers, so compare
filesystem free space after cleanup rather than adding image sizes.

Preview `dev-tidy --skip-git --skip-turbo --skip-wp-env --skip-supabase --kept` for images and build cache only.
This works without project roots. Repeat the same flags with --yes after authorization.
Running and stopped containers protect referenced images. The newest generic runtime tags stay.
Normal cleanup removes unused wp-env build tags and superseded runtime versions.

When the capability inventory detects WordPress data, read [WordPress](wordpress.md).
A missing wp-env directory does not prove that orphan containers or images are absent.

Add `--reclaim-volumes` to remove volumes that no running or stopped container references: unnamed
ones, and those of a wp-env project with neither a runtime directory nor a folder its name was
derived from. Named volumes of other projects stay. The folder search covers the home folder
outside `~/Library`, temporary folders, mounted disks and the roots. A project on an unplugged
disk is invisible to it, so read the previewed names before applying, and keep the flag out of
scheduled runs.

Only the script touches Docker containers and volumes. Preserve unrelated local databases.
Read [the command reference](../dev-tidy.md) for scheduling. Scheduling never enables purge.

## Reclaim unused public images

For a manual disk cleanup, use `dev-tidy --reclaim-docker-images PLAN` to write a private
preview. Choose a new plan path. Apply it with `dev-tidy --reclaim-docker-images PLAN --yes`.
The plan is tied to its Docker engine and lists only unused tags backed by reachable public
digests. Local Compose builds can have repository digests too. A digest is useful only after
the registry confirms it. Apply keeps images with unavailable digests and stops on changes to
planned tags or container references. It removes single-tag images by image ID, leaving images
with aliases across repositories or multiple tags in place. Image mounts block this mode
while Docker cannot expose their pinned IDs. A subsequent pull can restore a removed image by
digest.

OrbStack stores Docker data in a sparse file. Measure its allocated blocks and host free space
before and after cleanup. The file's apparent size and the sum of Docker image sizes include
space that is shared or unallocated. See [OrbStack storage](https://docs.orbstack.dev/faq).
