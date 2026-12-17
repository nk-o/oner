# dev-tidy

Reclaims what local development leaves behind, across every project on this
machine: git worktrees whose pull request already landed, the dev servers still
running inside them, local branches for merged or closed pull requests, wp-env
stacks whose plugin checkout is gone, and Docker images that pile up as duplicate
versions.

It belongs to the machine, not to any repository. Nothing needs to be added to
a project for it to be covered. The script walks the folders code usually lives in
(`~/Work`, `~/Projects`, `~/Code`, `~/Developer`, `~/dev`, `~/src`), finds git checkouts,
reads each one's `origin` remote, and asks GitHub about pull request state.

The skill's `SKILL.md` is how an agent drives it; this file is the reference for
what each pass removes and what it keeps. It runs on a runner only.

## Optional cleanup modules

Start with `dev-tidy --capabilities`. It reports tools, stores and inspection readiness without
Git fetches or deletion. Missing tools are optional; unreadable detected data stays protected.
Docker-only mode needs no project root when Git and turbo passes are skipped.

`dev-tidy --chrome-clones` is a separate macOS operation for proven-unused Chrome code-sign
bundles. It is never part of default cleanup. Read [storage guidance](references/storage.md)
for the native ownership check and the distinction from browser profile data.

## Running it

```bash
dev-tidy          # report only, changes nothing
dev-tidy --kept   # and why everything else was left
dev-tidy --yes    # apply, after the user saw the report
```

`dev-tidy --help` lists every flag.

Needs `gh` (authenticated) for pull request state and `docker` for the image pass.
Missing `gh` or `docker` skips its pass. T3 Code state: [t3](references/t3.md).

## Releasing ports without removing worktrees

```bash
dev-tidy --ports-only --kept
dev-tidy --ports-only --yes
```

This mode saves `.claude/launch.json` as `launch.released.json` in each completed
worktree's private git directory. Its files and branch remain. An exact head match
with a merged or closed PR, or the existing content proof, establishes completion.
An open PR or a git operation in progress prevents release. Uncommitted files stay
on disk and do not prevent release after a completed PR. Builds, tests, installs,
and migrations defer cleanup. Unknown completion retains the reservation and is
reported with `--kept`; age alone never stops a server.

The `worktree` skill's `wt.sh adopt` and `wt.sh ports` restore saved settings, validating ownership and
choosing a free port when another checkout took the old one.

The orphan pass includes `~/.codex/worktrees` by default and checks for the
checkout's `.git`, so a surviving Next cache does not keep a deleted worktree's
server alive. Only dev servers and their launchers are stopped in port-only mode.
A failed GitHub lookup reports the failure, keeps that repository's reservations,
and exits nonzero. Orphan servers can still be checked without GitHub.

## What it removes, and what it will not touch

A worktree or a branch goes on any of three proofs.

**The tip.** It is exactly the commit its pull request carried, and that pull
request is merged or closed.

**The content.** It has commits of its own, and every file those commits touched
is already byte-identical to the default branch.

**The sessions.** Every Claude app session and every Codex session that worked
in it is archived, and its tip is on the default branch or on a remote branch,
so removing it loses no commit. The app's records are read from
`~/Library/Application Support/Claude/claude-code-sessions/`, by working
directory and by branch, and Codex's from `~/.codex/sessions/` and
`~/.codex/archived_sessions/`, by working directory. An archived session is
finished work, so this proof takes the checkout that has nothing of its own and
the one whose work was pushed but never merged.

The second proof is there because of the squash merge. A squash rewrites the
commits it lands, so the original ones sit on no branch and on no remote, and
the tip stops matching the pull request head the moment anything is committed
afterwards. From then on the first proof can never let go of that checkout, and
a reused worktree keeps its several gigabytes forever. What survives a rewrite
is the files, which is why they are what the second proof reads.

Reading the default branch is only worth anything if it is current, so its ref
is fetched once per repository before the pass, `--jobs` at a time alongside the
pull request indexes. Nothing else is fetched, and nothing is pruned.

Left alone, always:

- worktrees with uncommitted changes, or with a rebase, merge, cherry-pick, revert or
  bisect in progress, and the branch each of them has checked out
- worktrees and branches whose pull request is still open
- a worktree or branch that a Claude app or Codex session not yet archived
  worked in, because the app reuses one worktree for many sessions and the
  newest may still be in use
- a client-managed worktree with an active task, a connected provider session, or unreadable
  state, and branches still referenced by the client even after checkout removal. See the
  [T3 Code protection rules](references/t3.md#state-and-worktree-protection)
- a worktree holding a legacy run log (`.oner/*/oneshot.md` or `.specs/*/oneshot.md`)
  that says running or waiting, because git ignores it and no proof above can see it
- the worktrees and branches of unfinished stages in a legacy `program.json` inside the
  primary checkout's `.oner/` or `.specs/`
- every worktree passed as `--keep PATH`, and its branch
- anything holding a file the default branch does not have, whatever its pull
  request says
- a checkout with no commits of its own, so a worktree made an hour ago and not
  committed to yet is still there in the morning
- the repository's default branch, and the long-lived names `main`, `master`,
  `dev`, `develop`, `development`, `staging`, `stage`, `production`, `prod`,
  `release`, `next`, `trunk`, `canary`, `beta`, `alpha`
- any Docker container, volume, or image a container still references
- the newest tag of every Docker image repository, except unused wp-env builds that can be rebuilt

A kept line carries the number that decides what to do about it. `3 of 41
changed files differ from main` is three files to open, not forty-one. `nothing
of its own` is a checkout that never committed anything. `0 of 41` cannot
appear, because that is the second proof passing and the checkout is gone.

Turborepo caches go by age. Every worktree of a repository writes into the
primary checkout's `.turbo/cache`, so it grows with every build of every branch
and never shrinks. An entry not written for seven days is removed, in the
primary checkout and in each worktree; a build that needs it again rebuilds it.
`--skip-turbo` leaves them alone, and `--ports-only` never touches them.

Worktrees nest (`.claude/worktrees/<group>/<name>`), and a grouping directory is
only removed once no git metadata remains anywhere beneath it.

### Detached worktrees

The editor checks a worktree out on a commit rather than on a branch, so most of
them carry no branch name. The directory name is the only handle left, and it is
the last segment of the branch. The script accepts that guess only when exactly
one pull request head matches it, and then still requires the commit check
above to agree. A directory named after nothing recognisable, such as a Cursor
worktree, is skipped.

### Dev servers

A dev server is found by its working directory, never by its command line. A
Next process reports itself as `next-server (v16.3.1)` with no path in it at
all, so matching the command line finds nothing.

Two passes:

- processes whose working directory is inside a worktree about to be removed
- processes whose working directory no longer exists and sat under a
  `worktrees/` path, left behind when a worktree was deleted without stopping
  what ran inside it. These are the ones that hold a port for weeks.

Anything running out of an application bundle is skipped, along with this script
and the shell and editor above it, and so is any shell, `tmux` or `screen`, or agent CLI
(`claude`, `codex`, `cursor-agent`): those are someone's session, not a server. A daemon inherits whatever directory it was
started from, so its working directory says nothing about who owns it.

The second pass respects `--root`. A process outside the roots was never this
run's to stop.

### wp-env

Each wp-env project keeps a full WordPress install, a compose file, and four
built images under `~/.wp-env/<project>`, or in a `~/.wp-env-*` home a tool chose,
and mounts the plugin from the checkout it was started in. That mount is written into
its `docker-compose.yml`, and it is the only link back. Once the checkout is gone the stack can never be started
again, so its database is unreachable whatever happens to it.

A stack goes when its checkout has disappeared, or when it is a worktree this run
is about to remove. Containers, volumes, images and the `~/.wp-env` directory all
go with it. Each removal is done one id at a time and says which ones refused, so
a stack is never reported gone while gigabytes of it remain.

A stack whose compose file has no plugin mount to read is left alone. There is no
way to tell whose it is.

`--stop-wp-env` also stops retained stacks when every project bind mount resolves to a checkout
within the roots and none has active work, a host process, an open run log, or `--keep`.
It preserves the containers, database and upload volumes, compose files, and WordPress files.
It checks activity again after listing containers and before each stop.
The stack's own WordPress and PHPUnit clones are runtime mounts, so their Git directories do
not need to be project roots. Active work in those clones still prevents stopping the stack.
Stop mode preserves orphan stacks too, including when their source disappears after the preview.
Run normal cleanup separately to remove them.
Keeping a runtime clone or any directory inside a stack also preserves that stack during normal cleanup.

`--purge-wp-env` discards every wp-env database and upload and runs only on the user's explicit
words; [wordpress](references/wordpress.md) has its rules. It cannot be combined with `--keep`,
`--stop-wp-env`, `--ports-only`, `--inspect`, `--drop` or `--skip-wp-env`.
`--skip-wp-env` and `--ports-only` skip this operation. Stopped containers continue to protect
their images. The Docker pass removes unused wp-env build tags without force, including builds
whose checkout still exists; their next start rebuilds them.

### Supabase

The Supabase CLI keeps each local stack, its database included, under `~/.supabase/stacks` and
records the project folder in the stack's `state.json`. A stack goes when that folder is gone and
nothing runs from it. Its port reservations go too, because the CLI has no command that releases
them.

A stack stays when its project is there, was on an external disk, or cannot be read. A missing
folder there says nothing about whether the disk is only unplugged, so wp-env stacks follow the
same rule. A network share mounted inside the home folder looks like any other folder: pass its
stack folder to `--keep` while the share is offline. `--skip-supabase`, `--stop-wp-env` and
`--ports-only` leave every stack alone.

### Reading what was left

`--kept` adds a line for everything the script refused to touch, with the reason:

```
kept      worktree redesign-right-sidebar-fa5e9a  (5 commit(s) added after the merged pull request)
kept      branch   claude/beautiful-dijkstra-1b4902  (no pull request)
kept      wp-env   wp-env-my-plugin-...  (checkout ~/code/... is still there)
```

Those are the ones that need a person; [git](references/git.md) says how to settle them.
