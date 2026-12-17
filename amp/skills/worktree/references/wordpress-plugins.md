# WordPress plugin checks

wp-env needs Docker. An orb on the `nikita-macbook` provider cannot start Docker as that
provider runs today (the container lacks the capabilities, writable `/proc/sys`, and cgroup
driver dockerd needs), so run WordPress work that needs wp-env, PHPUnit, or Playwright on a
runner. In an orb, run `docker info` first; if it fails, do the code and static checks there
and say the wp-env checks need a runner.

- Read the project's scripts and the installed `@nk-crew/plugin-toolkit` version first. With
  0.7.0 or later, iterate with the focused PHPUnit or Playwright checks the project supports and
  use `npm run play`, where the project has that script, for visual QA. In an older or
  unsupported checkout use its existing check commands. Check database behavior with the
  project's MariaDB-backed checks.
- Run the complete pre-PR checks before opening a pull request, and keep the release checks.
- Put the memory gate before each heavy check, joined with `&&`:
  `node <worktree skill dir>/gate.mjs --wait 300 && <check>`. Exit 75 defers the check.
- On a Mac, keep at most two heavy plugin checks running across all checkouts, counting one per
  shard. Use the toolkit's shared slots where supported and count other runs within that limit.
- Run PHPUnit and Playwright in sequence when they share a database.
- Stop only servers you started and remove only disposable environments you created, including
  on failure or interruption. When a server another person or task owns conflicts with a full
  check, use a separate checkout or wait until its owner stops it.
