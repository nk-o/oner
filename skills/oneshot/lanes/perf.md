### Perf lane

A measured slowness, or a goal to cut a resource cost or raise throughput, such as time,
bytes, memory, or queries ("make X 50% faster", "halve the bytes the app sends and receives"). Every change ties to a measurement,
and reading the source is not measuring.

1. **Baseline.** Reproduce the slow case on the surface where it was reported, on a workload
   that shows it (data size, history, concurrency). Measure it with one repeatable command: a
   profile, a trace, or a timing taken as the median of several runs. Record the number and
   the artifact path in the run log's **Checks**, and the target beside them, set per
   **Whole tasks** in `AGENTS.md`. For a slow browser interaction, use the
   [browser performance procedure](../references/browser-perf.md). If an `improve-code` plan
   supplied the workload and command, repeat them to establish the baseline here.

   A goal with no reported slowness starts with the benchmark instead: a fixed workload on the
   surface the goal names and one command that prints the median and spread of several runs,
   committed on its own before any change, so every later number comes from that command. The
   goal's number is the target. Done when the command is committed and its baseline is in
   **Checks**.
2. **Pin what users see and what gets written.** A faster path often changes behavior no test
   covers: an upsert that now overwrites a saved field, two saves that now race, a cache that
   serves a stale value, a smaller response that drops a field a caller reads. Before the
   first change, list in **Checks** what the measured path touches: the screens it renders,
   the responses or output it returns, the records and fields it writes, and the caches it
   reads or fills with what invalidates each. Save each screen into the run folder's `media/`
   as the Before, at the viewport and with the data of the workload. Write one command that
   runs the workload and dumps the responses and records it produced; a workload that writes
   first resets a local fixture, never production. Run it twice before the first change.
   Replace each value that differs between the two runs (generated ids, timestamps) with a
   placeholder numbered by first appearance, the same placeholder wherever the same value
   recurs, so a response that points at another record still differs. Keep that output in the
   run folder. With no screen, no output a caller reads, and no write, write `n/a:` and why.
3. **Hypotheses from the measurement.** Each one names a mechanism ("the sync on boot blocks
   first paint") and the move it implies: delete work nobody consumes, split or chunk the
   input, cache and say what invalidates it, index or queue instead of scanning, batch many
   small calls, defer until first use, move work off the interactive path. Try a move only
   when the measurement shows its signal.
4. **Gate.** The screen: the baseline, the target, the benchmark's workload for a goal, the
   mechanism, the change you intend, anything a user notices, and each change to an
   environment other people use that the hypotheses call for.
5. **One change, one measurement.** Make the change, run the same command. Keep it when the
   number moves past the noise, the checks stay green, and the pin holds: the screens match
   their Before, the dump matches the one from step 2, and each cache the change adds
   or moves returns the new value on a read right after a write. A difference the gate
   approved, or one logged under **Assumptions** per **Everything after the gate** before this
   comparison, does not break the pin. Otherwise revert it in full.
   One commit per kept change. Take the next hypothesis through steps 3 and 5 until the number
   meets the target. When no measured hypothesis is left before that, go to step 6 rather than
   ending. A later hypothesis a user would notice follows **Everything after the gate** in the
   skill, and one that changes an environment other people use waits for consent per the
   paragraph below.
6. **Estimate the floor.** A run that met the target ticks this step `skip: target met`.
   Otherwise, for each kind of work the path does on the same workload, such as the bytes
   that cross the wire, the round trips that wait on each other, the rows read, the
   allocations, or the frames, count what it does now and the least the outcome needs. Write
   both counts in **Checks** with how you counted. The gap is the largest ratio between them.
   When it is more than two, the cost is in the design rather than in a hot spot: name one
   structural change that would close it, such as a different algorithm, data layout,
   protocol, or place the work runs, and take it through step 5 under the same rule. One on
   the stop list in **Decisions** in `AGENTS.md`, or one that changes an environment other
   people use, is asked per the paragraph below and goes through step 5 on a yes. A kept one
   sends the run back to step 3 on the new measurement, once. The loop ends when the number
   meets the target, when the gap is two or less, when no floor can be counted defensibly
   (`floor: unknown` and why), when no structural change can be named or the one named was
   declined or left unasked under **Away**, or when the run's one structural change has been
   tried, and the run log says which.
7. **Cite the numbers.** Before, after, the delta, and the artifact path go into the run log,
   one row per kept change, and the pull request body cites only the rows its commits made.
   A target the run did not reach is reported as the number and the multiple it did reach,
   with the floor and what stands between them, never as met. When a goal run kept no change
   to the repository, revert its benchmark commit, keep a copy in the run folder, and end per
   **A run can end without a pull request** in the skill.

A change to a running environment rather than to this repository, such as a server setting, a
plugin's version, or a CDN rule, takes the same steps, and the run log records each one with
what undoes it. Changing an environment other people use, such as a shared server, a CDN, or
production, needs the user's consent, one of **Things only the user can do** in the skill. Ask
once every hypothesis that needs none has been tried, with every such change known by then in
one message, leaving out one the user's standing consent covers or one they declined. Each kept
environment change, its numbers, and what undoes it go in the report. A run that kept
environment changes and no commit ends after step 7 per **A run can end without a pull
request** in the skill, with `stopped: environment change, no commit`. A run that kept commits
runs the tail for them as written.

Then [`tail.md`](tail.md).
