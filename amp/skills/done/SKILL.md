---
name: done
description: >-
  The definition of done for a code change: picks the kind of work (bug, feature, multi-stage,
  production), proves the change on the real product, compares behavior with the base for
  existing users, and gets it reviewed before handing it over. Use for every bug fix, feature,
  refactor, or UI change in this thread, including a reported failure. Explanations and
  one-line edits do not need it.
---

# Done

Work in this thread. The thread transcript is the record, so keep no run log. Delivery (push,
pull request, merge) follows the project's Ship setting in Amp; this skill ends at a change
that is proven and reviewed.

## 1. Pick the kind

| Kind | It is | Proof | Review |
| --- | --- | --- | --- |
| Bug | A defect you can make happen now | A check that fails before the fix and passes after (`diagnose` finds it) | `prod-review` in a `Task`; external review when the fix touches code other callers reach |
| Feature | New or changed behavior | The acceptance criteria shown working where a user touches them | `prod-review` in a `Task` and `external-review` |
| Multi-stage | Needs more than one pull request, or parts that can run apart | Per stage, as for a feature | Per stage |
| Production | Touches stored data, money, access, auth, or a live integration | As for a feature, plus the migration or rollout run once against realistic data | `external-review` up to five rounds |

Say in one sentence which kind you are starting. Plan with `brainstorm`, then `spec`, only when
decisions are open or the work spans several stages; otherwise go straight to the work. For a
UI change, load `design-context` and `frontend-design` first.

## 2. Pin what must not change

Before the first edit, when the change reaches code that existing users or callers already hit,
capture what the base does today as a command you can re-run: a table of real inputs (stored
settings, saved rules, existing content shapes) and their current outputs. Take the inputs from
what users actually have, including old and odd shapes, not only the cases the task names. Done
when the table exists and every row ran on the base commit.

## 3. Build

Make the smallest change that delivers the request. For a bug, commit the failing test before
the fix when the test is worth keeping.

## 4. Prove it yourself

- Run the project's checks (`green-repo`).
- Re-run the step 2 table on the new code and show it as base against new, one row per input.
  Every difference is either the requested change or a regression to fix.
- Show the result on the real surface: the request through the running app, the endpoint
  through HTTP, the command through its CLI. For worst-case inputs, use `break-it`; for states,
  timers, or retries, `model-check`.
- For UI: screenshots at desktop and phone width, compared with the product's design
  (`design-review`). Take the final screenshots after the last edit; a capture from before a
  fix is stale. Show them to the user in the result.

Done when every row and capture is from the current head.

## 5. Review

Run the review the kind calls for. `prod-review` runs in a `Task` subagent briefed with the diff,
the intent, and the step 2 table; it does not see your conclusions. `external-review` gives one
other provider per round, at most three rounds (five for production). Fix only confirmed
findings, each with a check that fails before the fix, and keep the scope to the request.
Re-run step 4 on what the fixes touch.

## Delegation

- Noisy work, such as a code search, a browser check, or a review, goes to a `Task` subagent so
  its output stays out of this thread. Subagents that run at once write different files.
- A separate thread only for what a subagent cannot do: its own branch and pull request, another
  repository, a run that outlives this turn, a production check. Tell it to report back with
  `send_thread_message`. Once its work is over, its pull request merged or closed and its result
  taken in here, archive it with `update_thread`; one still waiting on checks or a review stays.
- A large initiative of several independent threads lives in a Space.
- Multi-stage work gets a plan from `spec` and is built with `implement`, stage by stage in this thread, or one thread per stage when stages are
  independent. Never split work that shares files or ports.

## Where it runs

In an orb, the repository is a fresh copy with its own network and Chrome: use the project's
default ports and the orb's browser. On a runner (a shared machine), use `worktree` for ports
and the memory gate, and the user's browser only through `bsk` when they ask.

On a page that lists customers, orders, or other people's records, read only what the check
needs: hrefs or a URL pattern with the ids masked, a field through its exact selector, or a
boolean when the check only asks whether a field is filled. Treat accessible names, titles, and
other row attributes as personal data. A brief that sends a browser check to a subagent repeats
this paragraph, because subagents do not get the workspace rules.

WordPress work runs in the orb like any other: the orb has Docker, so `wp-env start`, PHPUnit,
and Playwright work there. wp-env mounts the plugin under the checkout's directory name, so
`--env-cwd` is `wp-content/plugins/<that name>`. When the repository's `npm ci` runs `composer
install` and the orb has no Composer, use `npm ci --ignore-scripts` and run Composer inside
wp-env. Stop wp-env when the checks end. Only when `docker info` fails in the orb, do the code and
static checks there and run the wp-env checks on a runner.

## Tracker

When the work belongs to an Oner task, follow `issue-tracker`: status at start and end,
decisions, blockers, and the result with links to this thread and the pull request.

## Result

The reply says what now works, the base-against-new table (or a link to it), the screenshots
for UI, the review rounds and what they fixed, and anything not verified.
