### Perf lane

A measured slowness. Every change ties to a measurement, and reading the source is not
measuring.

1. **Baseline.** Reproduce the slow case on the surface where it was reported, on a workload
   that shows it (data size, history, concurrency). Measure it with one repeatable command: a
   profile, a trace, or a timing taken as the median of several runs. Record the number and
   the artifact path in the run log's **Checks**, and the target beside them, set per
   **Whole tasks** in `AGENTS.md`. For a slow browser interaction, use the
   [browser performance procedure](../references/browser-perf.md). If an `improve-code` plan
   supplied the workload and command, repeat them to establish the baseline here.
2. **Hypotheses from the measurement.** Each one names a mechanism ("the sync on boot blocks
   first paint") and the move it implies: delete work nobody consumes, split or chunk the
   input, cache and say what invalidates it, index or queue instead of scanning, batch many
   small calls, defer until first use, move work off the interactive path. Try a move only
   when the measurement shows its signal.
3. **Gate.** The screen: the baseline, the target, the mechanism, the change you intend,
   anything a user notices, and each change to an environment other people use that the
   hypotheses call for.
4. **One change, one measurement.** Make the change, run the same command. Keep it when the
   number moves past the noise and the checks stay green. Otherwise revert it in full. One
   commit per kept change. Take the next hypothesis through steps 2 and 4 until the number
   meets the target or no measured hypothesis is left, and say which one ended the loop. A
   later hypothesis a user would notice follows **Everything after the gate** in the skill, and
   one that changes an environment other people use waits for consent per the paragraph below.
5. **Cite the numbers.** Before, after, the delta, and the artifact path go into the run log,
   one row per kept change, and the pull request body cites only the rows its commits made.

A change to a running environment rather than to this repository, such as a server setting, a
plugin's version, or a CDN rule, takes the same steps, and the run log records each one with
what undoes it. Changing an environment other people use, such as a shared server, a CDN, or
production, needs the user's consent, one of **Things only the user can do** in the skill. Ask
once every hypothesis that needs none has been tried, with every such change known by then in
one message, leaving out one the user's standing consent covers or one they declined. Each kept
environment change, its numbers, and what undoes it go in the report. A run that kept
environment changes and no commit ends after step 5 per **A run can end without a pull
request** in the skill, with `stopped: environment change, no commit`. A run that kept commits
runs the tail for them as written.

Then [`tail.md`](tail.md).
