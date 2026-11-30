# Worktrees in Claude Code

`ExitWorktree` removes only a worktree that `EnterWorktree` created in the same session. It
cannot remove one `wt.sh` made, or one from before a restart, so use `finish` or `dev-tidy`.
