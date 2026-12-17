# Disk and memory

Measure free space and the largest directories before choosing what to clean. Source,
histories, and local databases are not reproducible; dependency and build output is. Keep
temporary source snapshots that may hold uncommitted work. Do not install a tool just to clean.

On macOS, measure the Data volume, not the root mount. APFS clones share blocks and sparse VM
disks report more than they allocate, so directory totals do not add up to physical use; compare
the same free-space measurement before and after.

For memory, read the pressure level, swap, and process use. RSS omits compressed pages. Judge
by pressure, not swap in use, which outlives the pressure that filled it. `node <worktree
skill's directory>/gate.mjs` prints the current level and exits 75 while it is critical. On
macOS, `vmmap -summary <pid>` shows the real footprint when RSS looks small, children included.

Under sustained pressure, stop the dev servers this thread started that no check or requested
preview needs, then defer the next heavy build or test. Leave other threads' work running. Stop
abandoned dev servers only through `dev-tidy --ports-only` (see [git](git.md)).

For a framework's own dev cache (Next.js, Vite), read the installed version's memory guide and
measure cold and warm runs before changing defaults. A Node heap limit does not bound native
compiler memory.

## Chrome code-sign clones on macOS

Chrome keeps temporary app bundles so signed resources survive browser updates. They are APFS
clones with a hardlinked executable, so their `du` total is not all reclaimable, and they are
unrelated to profiles, history, or the browser cache.

Preview `dev-tidy --chrome-clones`. It asks the kernel whether each clone's executable is open
(XNU's `FSIOC_FD_ONLY_OPEN_ONCE`); a busy or unreadable clone stays. Apply with `--yes` only on
the user's explicit words. For a subset, run `python3 <this skill's directory>/chrome-clones.py
--yes code_sign_clone.ABC123 ...` with the exact previewed names. It never restarts Chrome. Age
and `lsof` paths do not prove a clone unused.
