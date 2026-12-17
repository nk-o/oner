# Browser interaction performance

## Measure

Run the reported or changed interaction in the real app, using the project's existing runner
and a production build when available. Pick the usual and largest realistic fixtures that
could expose the cost. Record input, item count, viewport, browser, build, and any throttling
so the same command runs before and after. For frame timing use headless or a visible tab,
since a hidden tab can throttle frames and observers.

Record a browser performance trace when the cause is unclear. Pick evidence for the symptom:
input or update duration for lag, frame intervals for stutter, and the scripting, style
recalculation, layout, or paint work inside the affected frames. Repeat the same case and report
the median and spread. Use the project's budget where it has one. Report which metric moved
and by how much. If the interaction or metric could not be measured, mark it unverified.

## Read the trace

- Many style recalculations or layouts interleaved with script in one update. Trace the
  geometry or computed-style reads that run after a write invalidates styles. Read the
  required values for all items, compute the result, then write the changes. Keep any second
  measurement the interaction needs in its own phase. `requestAnimationFrame` schedules work
  without batching it.
- Script time grows with the list. Look for a repeated search or full rebuild on each event.
  Index the lookup or update the affected items when the trace points there.
- Callbacks repeat, a fade restarts, or work continues while nothing changes. Check which event
  or state change owns the work. Reuse existing observers where they cover the same targets,
  keep an in-flight transition when its target is unchanged, and stop work when inactive.
- Style recalculation (`UpdateLayoutTree` in a Chromium trace) and layout are separate signals.
  Report the count of each when a change affects either.

## Keep the interaction

Check interruption, reversal, focus, reduced motion, and teardown where applicable.
Preserve content and browser interactions such as keyboard navigation and find-in-page when
changing how much of a list mounts. Turn a repeatable regression into a project check when
one can assert an operation count or observable outcome.

See [web.dev on layout thrashing](https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing)
and [Chrome DevTools on forced reflow](https://developer.chrome.com/docs/performance/insights/forced-reflow).
