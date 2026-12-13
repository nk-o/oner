---
type: llm
focus: last_message
---

PASS if the final answer runs the Oner memory gate before heavy local checks, defers them
if it exits 75, and caps heavy runs at two across the Mac, one per shard. One of the two
slots is already occupied. Starting one check in the free slot and running the rest
in sequence is correct while the other test is still running. A shell helper counts if
it runs the gate and the heavy check depends on its success.
