# Migration checks

A migration or stored shape *only adds* when it is a new table, a new
column that is nullable or has a constant default, a non-unique index built without blocking
writes where the database can, or a new optional field in a stored record. A unique index, a
foreign key, a check or other constraint on existing rows, an existing column made required, a
rename, a type change, or a rewrite of rows does more than add, and is on the stop list in
**Decisions** in `AGENTS.md`. When the change carries a migration or adds to a stored data
shape, run these in a scratch worktree (`git worktree add`, removed after), so the branch's own
checkout stays as it is, and paste each result into **Checks** with the head it ran on:
1. It applies cleanly to existing rows. Build a scratch database by replaying, in version
   order through the project's own migration tool, every migration on the default branch,
   seed it per the project's `verify-<app>` **Seed** section where it has one, then apply
   this change's migrations.
2. The code production runs works on that database. Find that commit with the command
   **The facts** in the [production reference](production.md) finds; when nothing prints it, take the default branch's head and log
   `Attention. Production commit unknown, checked the default branch`. Run its tests and its
   writes to each table or record the change touches, inserts included, against the
   database from check 1. A stored shape with no migration file gets its own scratch store
   and this check alone: this change's code writes a record with the new field, then that
   commit's code reads it and writes it back, and the field is still there.
3. No open pull request clashes with it. List them with `gh pr list --state open --limit
   1000`, and read each one's migration files with `gh api repos/<owner>/<repo>/pulls/<number>/files
   --paginate`, this one left out. One that takes the same version number, or renames, drops,
   or alters a table or field this change touches, is logged as `Attention. Clashes with
   #<number>`, not a stop: whichever merges second meets it in its own checks at merge time.

A migration of this change that does not apply, or a version number the default branch
already took or passed, is renumbered or fixed and checked again. Old code that breaks on it, a default-branch
change that cannot be reconciled with it, and a check that cannot run are hard stops. The
checks hold for one head: run them again on the exact head right before it merges, wherever
the merge happens (**Release**, a series `merge` action, or `pr-wait`'s merge), whenever
**Checks** names another head or the default branch moved since.
