---
name: prod-review
description: >-
  Reviews code by what it will do in production: ranks by blast radius and verifies every finding
  before reporting it. Use when asked to review a change, a branch, a pull request, a diff, or a
  feature, path, or subsystem that already shipped, and again on the fixes from a previous round.
argument-hint: "[PR number, branch, path, or feature; defaults to this branch's diff]"
allowed-tools: Bash(git status*), Bash(git log*), Bash(git diff*), Bash(git show*), Bash(git grep*), Bash(git ls-files*), Bash(git merge-base*), Bash(gh pr view*), Bash(gh pr diff*)
---

# Review

- Branch: !`git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "(not a git checkout)"`
- Default: !`git rev-parse --abbrev-ref --verify -q origin/HEAD 2>/dev/null || echo main`
- Uncommitted: !`git status --porcelain 2>/dev/null | wc -l | tr -d ' '` file(s)
- Size: !`d=$(git rev-parse --abbrev-ref --verify -q origin/HEAD 2>/dev/null || echo main); s=$(git diff "$d"...HEAD --shortstat 2>/dev/null); echo "${s:-nothing between $d and HEAD}"`

Target: $ARGUMENTS

Two shapes, and the target decides which:

- **A change.** The default when no target is given: `git diff <default>...HEAD`, plus
  `git diff HEAD` when the working tree is dirty. A PR number or a branch names a different
  one. The baseline is what the default branch does today.
- **Shipped code.** A feature, a path, a subsystem, or a file, with no diff behind it. The
  baseline is what the code promises: its callers, its tests, its docs, the data it already
  stores. Every step below still runs, with the substitution each one names.

Name the shape beside the rung when you size the job. For migration-version
checks, use the published default branch even when an unpublished commit is
the requested diff base. A defect in shipped code already reaches
users, so it outranks anything that would only merge badly.

## 1. Size the job

Ceremony is a cost. Match it to the job, and say which rung you picked and why.

| The job | Do this |
| --- | --- |
| Small, and touches none of what the next row names | Steps 3 to 5. Read every hunk and its enclosing function yourself, with no fan-out and no bucket sort |
| Medium, shipped code, or touches shared code, access, stored data, concurrency, or CI at all | Sort into buckets, then take the seams and the passes they call for from [the full method](references/full-method.md) |
| Large, or crosses layers, schema, or infrastructure | The full method, with parallel passes |
| A previous round's fixes | Check the named findings against the fix commits and trace callers affected by those corrections. Report regressions and release blockers. List unrelated discoveries separately without expanding the review |

A small change gets a short, confident answer. At every size, nothing gets reported that you
did not open the code to check.

## 2. Decide what actually ships

Sort the code under review into three buckets and write down which is which:

| Bucket | Test | Bar |
| --- | --- | --- |
| **Live** | Reaches a real user who did nothing, already or the moment this merges | Every changed line, differentially. With no diff, every line on a path a real user reaches |
| **Dormant** | Behind a flag that is off, a new entity nobody has yet, a caller that does not exist | Correctness only. A bug here is fixed on the default branch, not in an incident. Code this change adds that nothing outside its own tests calls is a finding for this change, to wire or remove, unless something outside the repository calls it, such as a package export, a route, or a hook |
| **Inert** | Tests, fixtures, docs, generated files | Read tests against the Tests kind in `<the deslop skill's directory>/criteria.md`, or against **Proving and reviewing** in `AGENTS.md` when `deslop` is turned off. A test it would remove, and a relaxed gate, are findings |

Prove each placement rather than assuming it: grep for the callers, check whether the flag is
on, check whether any row of the new type exists. "Nobody has this entity yet" is a claim you
can verify, and it separates an urgent finding from a note. Give attention by bucket, not by
line count: a twenty-line change to a shared path outranks five thousand new dormant lines.

Write down the expected load beside the buckets: one person running a script, or many users and
processes at once. Take it from what the repository says, such as the README, the deploy
config, replica and worker counts, and cron schedules. A race, an unbounded list, or a query
per item is a finding when the expected load triggers it, and a note when only a larger load
would.

## 3. Trace what changed

At every size, at least:

- Name an existing user and an action, and answer whether they still get exactly what they got
  before. With no diff, answer whether the code keeps what it promises that caller.
- For every function whose signature or semantics changed, check each caller. For every deleted
  or replaced line, find where the new code keeps what it held.
- For a route, handler, job, webhook or query that is new or changed, check who can reach it and
  whether the code checks that caller against the object it touches, and follow user input that
  reaches SQL, a shell, HTML, a fetched URL or a file path.
- Check the added lines for this stack's known footguns, and for a rule in the repository's own
  instructions file that a line you can quote breaks.
- Run the project's own checks, or read the results the brief carries. Do not fix what fails.
- Run the change at the edge the code admits: the longest accepted value, nothing at all, a
  failed dependency, the same action twice.

## 4. Verify, defaulting to refuted

Every candidate gets one adversarial check that tries to **kill** it, quoting the decisive line.

| Verdict | Meaning |
| --- | --- |
| `CONFIRMED` | You can name the inputs or the interleaving, and the wrong output |
| `PLAUSIBLE` | The mechanism is real, the trigger depends on timing, config, or scale |
| `REFUTED` | The code does not say that, or a guard elsewhere covers it. Quote it |

Report `CONFIRMED` and `PLAUSIBLE`.

Name the evidence each verdict reached: 2 pointed at a `file:line` or the library's source, 3 walked
the failure case step by step, 4 ran code that calls the real thing and fails loud when wrong,
5 reproduced it in the running app. Below 4 the claim is unproven, and the report says what
would prove it.

## 5. Report

One numbered list, ranked by blast radius: correctness in the Live bucket first, cleanup in
code that runs nowhere last. Number every finding from `1` in a single flat sequence across
the whole report, with no per-section restarts, no letters, and no gaps, because the reader asks
for fixes by number.

Each finding is one entry, and looks like this:

```
### 3. Retry releases a claim it no longer holds (`worker/claim.ts:88`)

`CONFIRMED` · level 3 · Live · a retry can clear the claim another attempt already won, and
the sweeper then skips that row forever.

Two attempts land inside the same 50 ms window. The second takes the row; the first's
`finally` clears `claimed_by` without checking who holds it, leaving queued work nobody owns.
```

| Part | Rule |
| --- | --- |
| Title | The defect in a few words, then the `file:line` you opened in parentheses |
| Line under it | Verdict, the evidence level from step 4 the check reached (3 traced, 4 ran code, 5 reproduced), bucket, one sentence: what breaks and for whom |
| Trigger | Inputs, state, or interleaving → the wrong output. Two or three sentences, and only when the line above does not already make the mechanism obvious |

Keep the report to that list. No preamble, no background paragraph per finding, no proposed
patch pasted as a diff. A fix that needs an argument to justify it is a question for the
reader, not a subsection.

Report every confirmed defect rather than cutting the list to a round number: give the tail
one numbered line each. Where a real finding is out of scope to fix now, say so in its own
entry and say why. An honest deferral beats a half-built fix.

Close with three lines, not sections. First **Gate edits.**: every hunk that changes a check
rather than the code it checks, such as a deleted or loosened assertion, a skip or only, a
timeout, a retry count, a threshold, an updated snapshot, a suppression, or a CI or linter
config. Find them in the diff's test, snapshot, and config files and in its added suppression
comments, read each one, and say what it relaxes. One with no measurement in the diff and no
decision from the user is a finding, per **Proving and reviewing** in `AGENTS.md`. With none, write
`Gate edits. none`, and for shipped code, `Gate edits. not a diff`. Then what you traced and
found unchanged, and what this review could not reach. Name the load you assumed in one of
them.

## 6. If you also fix

Run `resolve-review` on the list you just wrote, keeping its numbers.

## Rules

- Every claim cites a `file:line` you opened. Never from a filename, a diff header, or memory.
- A convention counts when you can quote the line that breaks it *and* either the rule from a
  file the repository owns or the pattern itself: at least three of the closest comparable
  names or shapes, each cited, follow it and none departs. Otherwise it is a preference, and
  preferences are not findings.
