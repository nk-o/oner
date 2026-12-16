# The full review method

For a medium or large change and for shipped code, after sorting the code into buckets.

## Rank, and name the seams

Order the Live bucket by *users affected × how hard it is to undo*. Schema changes and data
migrations come first, because they run against real rows and reverting the commit does not
undo them. Then shared code an existing user already reaches. Then everything else.

Name the seams before reading, because this is where findings concentrate:

- Every function whose **signature or semantics** changed. Grep every caller, check each one
- Every **deleted or replaced** line. Name the invariant it held, then find where the new code
  re-establishes it; if you cannot, that is a finding
- Every **shared component, helper, or type**. Find the consumers that relied on the old shape
- Every **new step in an existing pipeline**. What does it cost when it does nothing?

With no diff there is nothing to call *changed*, so the seams are the edges of the thing under
review: its entry points, the shared state it reads or writes, every caller outside it, and the
data it has already stored. Same rule, different way in.

## Choose the passes

Pick by what the change actually touches. Running all of them produces volume, not findings.

| Pass | Run it when | Looks for |
| --- | --- | --- |
| **Differential trace** | Always | Does a named existing user, doing a named action, still get what they got before? |
| **Removed behaviour** | Anything was deleted or replaced | Guards, validations, error paths, and tests whose invariant never came back |
| **Caller tracing** | A signature or contract changed | Call sites that no longer hold: new precondition, changed nullability, new throw, new ordering |
| **Data and migrations** | Schema, SQL, or stored data changed | Behaviour on a populated table: locks, rewrites, unbounded updates, policies that widen |
| **Concurrency and lifecycle** | Locks, retries, queues, background work, caches, timers | Interleavings, double-spend, orphaned work, a lock released by the wrong holder, a claim nothing releases. `model-check` settles a suspected interleaving by running it |
| **Boundary inputs** | A new or changed surface a user or caller touches | What it does at the edge the code admits: the longest accepted value, nothing at all, a failed dependency, the same action twice. `break-it` runs these |
| **Access and injection** | A route, handler, server action, job, webhook, or query is new or changed, or code reads a session, a role, or a tenant | Who can reach it, and whether the code checks that caller against the object it touches, not only that someone signed in. Tenant scope on every query. User input reaching SQL, a shell, HTML, a redirect, a fetched URL, or a file path. A webhook with no signature check. Secrets or personal data in logs, errors, responses, or the client bundle. A finding names the input an attacker controls and the boundary it crosses |
| **CI and automation** | `.github/workflows` or another pipeline file changed | `pull_request_target` or `workflow_run` that checks out or runs the pull request's code. Text an outsider writes, such as a title, a branch name, or a comment, inside a `run:` line or an agent's prompt. A token with more permissions than its job uses. An action pinned to a tag that can move |
| **Dead ends** | New state machines or gates | States a user can enter and never leave: work assigned to something that never runs, a refusal with no way forward |
| **Weight** | A shipped library, the first page load, or code that runs every frame | Bytes or time the change adds, measured before and after with the project's own size or timing script, or a gzip of the built entry when it has none |
| **Language and framework** | Always, cheaply | The known footguns of this stack, in the lines the diff adds |
| **Conventions** | The repo owns an instructions file | Rules you can quote, broken by lines you can quote |

The differential trace is the one pass worth running every time. "Find bugs" produces noise;

> Does `a named existing user` doing `a named action` get exactly what they got before?

produces findings. Name the persona and the action, trace it, and answer.

With no diff there is no *before*, so the reference becomes the promise. Name the persona and
the action the same way, follow the path end to end, and at each step ask what this code
promises its caller and whether it keeps that promise on the inputs that actually arrive. A
promise the code breaks is a finding whether or not anything changed recently.

## Fan out, and brief properly

On the large rung, the parent can run parallel passes under
[QA and review]({{target_dir}}/oner/session/checks.md). A delegated reviewer works alone
and ends at Report.

Give every pass the same three things, or it reports the wrong bucket's nits:

1. **The deployment context**, meaning what is Live, what is Dormant, the expected load, and
   why you know
2. **Its scope as a concrete command** it can run itself
3. **The named seams**, with instructions to trace callers and cite `file:line`

Require each pass to state where a path is **unchanged**, not only where it found something,
so the reader can tell thoroughness from luck. Do not let one pass suppress another: when two
flag the same line for different reasons, keep both and dedupe at verification.

## Go deep where it matters

Breadth is the passes. Depth is one complete trace. Pick the single most consequential path,
the one most users hit or the one that touches money, data, or access, and follow it end to
end through the changed code, into the callees, and back out. Sampling hunks finds typos;
following one path finds the design mistake.

Run the project's own checks and read what they print. Do not fix what fails here: a failure
that was already there is a fact about the baseline, and one this change introduced is a
finding.

When that path leaves the repository, reading it is not enough. A wire format, a stored column
another service reads, the internals of a pinned library, a file another language parses: grep
stops at the boundary and the trace becomes a guess. Run the `/blast-radius` skill on that
path, unless the brief already carries its result for that path. It names the one fact the
change is safe because of and proves that fact by running code, which is evidence level 4 instead of 2.

## When to stop

Inside a oneshot run, the tail's **Resolve** step sets how many rounds run. Run alone,
rounds end when the *character* of the findings changes, not when they stop arriving, since a
large change yields tail items forever. Stop when new findings are confined to dormant or
cosmetic code **and** your own fixes have stopped introducing regressions. If the last round's
fixes produced a new defect, review the fixes rather than run another broad pass.

The risk left then is usually the kind review cannot reach: untested paths, a migration that
has only met an empty database, code no human has read. Name which is still open instead of
running a round that will not find it.
