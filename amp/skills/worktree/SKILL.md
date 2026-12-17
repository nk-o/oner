---
name: worktree
description: >-
  Runs a feature on a git worktree of a runner (a machine several threads share), from creation
  with its own dev port and env files to removal once its pull request has merged, and gates
  heavy commands on memory pressure. Use on a runner when starting a feature in a worktree,
  when a thread begins in a runner-created worktree and .claude/worktree.json exists, when
  checking open worktrees, when finishing one, and for stale-port complaints. Not needed in an
  orb, which has its own container, copy of the repository, and network.
---

# Worktree lifecycle (runners only)

In an orb, skip this skill: nothing is shared there, so the project's default ports and plain
`git switch -c <branch>` are right.

All commands come from `wt.sh` in this skill's directory; call it by its absolute path. Read
`wt.sh --help` when a flag is unclear, and fix the script rather than re-implement a step by
hand. Its port lock and saved launch settings live in the clone's `.git/oner/`.

| Stage | Command |
| --- | --- |
| Thread began in a worktree the runner made | `wt.sh adopt`: copies env files, assigns the port, installs |
| Start a feature from the primary checkout | `wt.sh new <name>` |
| Repair copied launch settings | `wt.sh ports [<name>]` |
| See what is in flight | `wt.sh status`: branches, uncommitted changes, ports up or down, PR state |
| Remove a merged worktree | `wt.sh finish`, a dry run; show its plan, get a yes, then `--yes` |

`finish` removes and never merges; it refuses a pull request that is still open. A shell inside
the worktree cannot delete it, so run `finish` from the primary checkout.

A local database, container stack, or generated-types file is shared by every checkout on the
machine. Only one worktree changes a schema at a time; check the project's `AGENTS.md` before a
migration or database reset.

## Dev servers and the memory gate

Run a dev server only while a step needs the running app, and stop the ones you started when
that step ends. Reuse a running server only after checking that its listener's working
directory is this checkout. Keep server logs outside the watched source tree, such as in
`.amp/in/`, since a server watching its own log reloads in a loop.

Before a dev server, a full build, a full test run, or a browser test, run
`node <this skill's directory>/gate.mjs --wait 300 && <command>`. Exit 75 means memory stayed
critical for five minutes: stop the servers this thread started, do work that needs none, and
try again. Say in the result which check waited.

A server the user should open, such as a preview, runs as a supervised Amp service, so it
outlives the turn: `amp orb service start <name> --command '<start command>' --port <port>
--portal`. Share the portal URL it prints, and stop it with `amp orb service stop <name>` when
the user is done.

## When a repository is not set up

`wt.sh` needs a committed `.claude/worktree.json`. When it is missing, run `worktree-setup`
instead of writing the file by hand.
