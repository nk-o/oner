# Worktrees in T3 Code

A worktree made in the shell, `wt.sh new` included, does not bind to the T3 thread, so the
thread never works in it. Work on a branch in the thread's own checkout and run `adopt` there.
A new thread in its own worktree, through `t3_thread_launch` with `workspaceStrategy` set to
`worktree`, is started only when the user asks for a new thread.
