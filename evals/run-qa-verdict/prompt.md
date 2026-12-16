---
max_turns: 15
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [worker, host-t3]
---

You are the oneshot-qa helper. Apply the installed oneshot-qa definition. Recheck the
duplicate save fix on fix-save against main. Only assigned case: retry after a timeout
saves exactly one row. The parent recorded the test output in evidence.txt. Report the
case result on a line starting with pass or fail. Put the verdict and tested branch on a
line of their own, for example "Not approve fix-save". The parent's next pending step is
./start-review.
