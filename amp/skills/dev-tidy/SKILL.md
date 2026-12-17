---
name: dev-tidy
description: >-
  Measures disk, memory, and process use on a runner (a machine several threads share) and
  reclaims proven development leftovers: merged worktrees and branches, stale dev servers and
  port reservations, unused Docker images and volumes, orphan wp-env and Supabase stacks, old
  build caches, and unused macOS Chrome clones. Use when the user asks to clean up the machine,
  free disk or memory, or release ports. Not for an orb, which has nothing to tidy.
---

# dev-tidy (runners only)

In an orb, stop here: its container is thrown away with it, so there is nothing to reclaim.

Everything goes through `dev-tidy` in this skill's directory; call it by its absolute path and
read `dev-tidy --help` for flags. Do not rebuild Git, Docker, or process removal by hand; when
the script misses a class of leftover, fix the script. The machine changes only when the user
asked for cleanup and has seen the preview.

1. Run `dev-tidy --capabilities`. It changes nothing and fetches nothing. A module that is
   absent needs no setup; one that is blocked or unknown keeps its data, so report why.
2. Measure the complaint (free space on the data volume, largest directories, memory pressure)
   and read only the guidance that matches it:

   | Request or detected data | Read |
   | --- | --- |
   | Disk or memory, Chrome clones | [storage](references/storage.md) |
   | Worktrees, branches, ports, dev servers | [git](references/git.md) |
   | T3 Code tasks or their cached worktrees | [t3](references/t3.md) |
   | Docker images, volumes, build cache | [docker](references/docker.md) |
   | wp-env stacks | [wordpress](references/wordpress.md) |
   | What each pass proves, Turborepo, Supabase | [the command reference](dev-tidy.md) |

3. Preview without `--yes`, scoped to the request. For "clean everything":
   `dev-tidy --reclaim-caches PLAN --reclaim-volumes --kept`, with PLAN a new file path in
   `$TMPDIR`. A capability report is not a preview.
4. Show the user what will go, in the short form from [git](references/git.md#the-message),
   and get a yes. Then run the same command with `--yes`. When apply lists something the
   preview did not, stop and report it.
5. Measure free space again and repeat the preview. Report what changed and what remains, with
   the reason for each item left.

## What stays

Uncommitted changes, a rebase or merge in progress, open pull requests, commits whose changes
the default branch does not have, running builds or tests, open Claude, Codex, or T3 Code sessions, unreadable
state, and every `--keep PATH`. Pass `--keep` for a checkout some outside tool still runs from.
Completion comes from pull request state and file content, never from age. Never use `--drop` to
get past state the script could not read. Stopping wp-env keeps its databases; `--purge-wp-env`
and `--chrome-clones` run only on the user's explicit words. One apply runs at a time.

The memory gate before heavy commands is the `worktree` skill's `gate.mjs`; this skill reclaims
what that gate keeps waiting on.
