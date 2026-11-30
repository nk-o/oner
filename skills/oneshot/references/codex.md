# Oneshot captures in Codex

When the `visualize` skill is installed, use `--host codex` and write into the thread's
writable visualization directory or the run folder. Copy the line printed by the command
into the report exactly, on its own line. The command re-encodes captures with `sips` or
ImageMagick for the 1 MB limit and exits nonzero if they exceed it. Crop to the changed area
and retry. Put a recording on the page with `--video <label> <path>`. A recording too large
for the limit goes on a `--host file` page linked by absolute path.
