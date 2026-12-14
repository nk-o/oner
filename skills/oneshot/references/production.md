# Releasing to production

A release merges a ready pull request, waits for the repository's own pipeline to deploy it,
and proves production runs it and still works. The tail's **Release** step releases one run's
pull request this way, and a series releases each of its stages the same way.

`series.mjs`, in the skill's folder, owns the state. Call it by absolute path,
`{{skills_dir}}/oneshot/series.mjs`. It reads GitHub, git, and production, records a
transition only on evidence it saw, and prints the next actions. It never merges, pushes, or
deploys. You do, one command at a time, and run `next` again.

## The facts

Before anything merges, find these, in the CI workflows, the deploy provider, and the
project's `AGENTS.md`. They are found, never asked.

- The merge method the repository uses.
- The checks GitHub must report green, or, where CI does not run on pull requests, the local
  gate command that replaces them as `release.localGate`.
- The command that prints the commit production runs.
- The command that proves a change's migrations are applied.
- The read-only production checks, including one for each live behavior the change could break
  without an error, such as a page's analytics request from a fresh browser profile, recorded
  and aborted so the check counts no visit. A permission or grant check asks the system for the
  target role's effective access, not a listing filtered by the caller's own rights, and
  includes a grant known to exist as a positive control.
- The timeout.

Each command runs from the primary checkout, where a deploy provider's local project link
lives. That checkout's files can be older than production, so a command calls a production URL,
the provider's CLI, or `gh`, never a script of the repository. A script or query a command
needs goes in the program folder's `release/`, never in a scratchpad, a tool's own folder, or a
temporary directory, because the agent that continues may run on another host. `series.mjs`
refuses a command that calls a file under the home directory outside the program folder. A
check reads a response into a variable before matching it, because `curl | grep -q` under
`pipefail` fails on a match when `grep` closes the pipe early. Run each command once against
production as it is, and paste what it printed into **Checks**.

## The program

The program folder lives in the primary checkout (the first entry of `git worktree list`), at
`NNN-slug/` in the directory printed by `node {{skills_dir}}/oneshot/project-state.mjs "$PWD" --create`, with the next free number there, so a branch switch or a removed worktree
never touches it. It holds `program.json` and a series log `oneshot.md` with a `## Now`
section. Write `program.json` once; after that it changes only through `series.mjs`, `amend`
included, never by hand.

```json
{
  "status": "running",
  "authorization": "<the user's words, verbatim, or oneshot.release: production>",
  "release": {
    "merge": "squash",
    "checks": ["test", "build"],
    "deployed": "curl -fsS https://app.example.test/version",
    "migrations": "<exits 0 once $SERIES_COMMIT's migrations are applied>",
    "accept": ["<a read-only production check>"],
    "timeoutMinutes": 30
  },
  "stages": [
    { "id": "schema", "title": "Add the nullable column", "migrations": true, "accept": ["<check>"] },
    { "id": "backfill", "title": "Fill the column", "after": ["schema"], "accept": ["<check>"] }
  ]
}
```

- `deployed` prints the commit production runs. The first full sha in its output that names a
  commit wins, then the first short one. `migrations` and every `accept` exit 0 to pass, and read `SERIES_STAGE`,
  `SERIES_COMMIT` (the stage's merge commit), and `SERIES_DEPLOYED`.
- `checks` names at least one check every head must report.
- A stage's `accept` holds the production checks that prove what it ships. A check that only
  proves production runs the merge passes every stage, so `next` holds a merge until the stage
  has its own, or an `acceptWaived` reason when no read-only check can see it.
- `base` defaults to the remote's default branch, and a stage's `branch` to `<slug>-<id>`.
- A stage that carries a migration sets `migrations`. A stage that touches the schema,
  migrations, a lockfile, or deploy config sets `"serial": true` and never builds beside
  another serial stage that has not merged.
- `parallel`, 1 or more, caps the stages built at once, counting those whose pull request is
  open but not yet approved for merge. The installed `orchestration.parallel` is
  `{{orchestration_parallel}}` and caps worker slots across the machine: at `auto` a slot is
  granted at normal memory pressure, four at most when no pressure signal is available.
  Warning or critical pressure queues launches after the idle-server reap.
- Without `authorization`, the program builds at most one stage.

Every other field is written by `series.mjs`. A record it refuses names the field.

## Driving it

Run `next`, take every action it prints from the first line down, and run `next` again, until
it prints `complete` or `stopped`. Read its whole output: a pipe through `head`, `tail`, or
`sed` drops the actions sorted last. One session coordinates a program; another that only needs
its state runs `series.mjs report`, which changes nothing. In T3 Code, [link every stage PR to
the top-level thread](../../pr/references/t3-code.md#link-a-delegated-pr) as soon as its URL is
known, using `report` to recover URLs on takeover.

| Action | What you do |
| --- | --- |
| `start` | Cut the stage branch from the updated default branch. With `.claude/worktree.json`, use `{{skills_dir}}/worktree/wt.sh new <branch>` unless the client supplies the checkout. Otherwise `git fetch origin` and `git switch -C <branch> origin/<base>` in the assigned checkout; in T3 Code follow its [checkout reference](t3-code.md#checkout). Open the stage run there and build it. |
| `attach` | Ask the host about the worker the detail names, including when its pull request is already open. Running: `bind` it again. Ended: `ended --attempt <id>` and `next`. When the host cannot tell, ask the user before starting a replacement. A detail that names a series runner leaves the program with that runner. |
| `review` | Check the pull request at the named head, then `series.mjs reviewed --stage <id> --head <full sha>` once the review passes. A conflict-free update from the base keeps the review. |
| `tracker` | Find the stage's owner issue in `tracker.json`. When every stage of that issue is done, post its result per **Initiatives** in `issue-tracker`, creating it only when missing, move the issue to done, and read both back. Otherwise write nothing. Then `series.mjs tracked --stage <id>`. A retry finds the comment and writes nothing new. |
| `build` | Work the stage run until its pull request is open. |
| `restart` | The branch was cut before a stage it needs merged. Remove it and start again. |
| `fix` | A fresh delegate handles the [PR event](../../pr-wait/references/events.md) `next` names in the stage's checkout, and pushes. It does not wait. |
| `update` | Merge the default branch into the stage branch, run `green-repo`, and push. |
| `merge` | A stage with a migration or a stored shape runs the tail's **Migration checks** first, on this head. With a local gate, run it first in the stage's checkout, and work a failure as a `fix`. Run the printed `gh pr merge` command exactly, as a command of its own, then `next`. |
| `accept` | Once the stage's log shows its production check failing on production as it is, `series.mjs amend --stage <id> --accept "<command>"`. When the stage run wrote none, a fresh delegate writes it. When no read-only check can see the stage, `--waive-accept "<reason>"`. |
| `wait-checks`, `wait-merge`, `wait-deploy`, `wait-verify`, `wait-slot`, `hold` | `series.mjs next --wait 1800`, which returns once an action other than a wait appears. Where the client wakes the session when background work ends, run it in the background and follow the client's handoff ([T3 Code](t3-code.md#background-work)). Otherwise run it in the foreground with the longest timeout the host allows. |
| `fix-forward` | Cut the branch it names from the updated default branch and run the fix lane there on the failure it quotes, as a stage run: its log carries `Series. <program folder> stage <id>`, it works through Ship and never merges, and the program merges it. The stage stays open until the fix passes production. |
| `ask` | The stage it names waits on the user, with the stages after it and every merge while it holds the release. Hand the other stages' work to background delegates first, then ask per **Waiting** and end the turn. |
| `asked` | The question is already out. Ask again only if the user has not seen it. |
| `cleanup` | For a shell-owned worktree, `wt.sh finish <name>` from outside it, then again with `--yes`. Leave client-owned checkouts to their client. Something outside the program still running there stays, named in `## Now`. |
| `complete` | Report. |
| `stopped` | The program was cancelled. Confirm through the host that every delegate you started ended, release their attempts with `ended`, and return. |

The launch actions `start`, `build`, `restart`, `fix`, and `fix-forward` reserve a slot and end
with the attempt id in parentheses. Run `series.mjs launch --attempt <id>` right before starting
the delegate, and launch only on exit 0. Then `series.mjs bind --attempt <id> --worker <host
id>`, with `--pid <pid>` for a local process that lives as long as the worker, and `next` again
before another launch. GitHub approval clears a review wait `next` recorded for
`REVIEW_REQUIRED`; a manual review wait clears only through `resume`.

**Waiting costs a pass over the whole context.** Every wait is one long call: `next --wait` for
GitHub and production, the host's own wait for a delegate. A loop of short waits, `sleep`, or
`gh pr checks` re-reads the context on every pass.

**A commit after the review reopens it.** A fix, or a merge of the default branch with
conflicts resolved by hand, runs the tail's review again on the commits after the reviewed head
before `merge`. A plain update with no conflict does not.

## The handoff

A program may stop at any point and continue in another session, on another agent. Keep a `##
Now` section in the series log, rewritten at every stage transition and before every turn that
waits: each stage in progress with its branch, worktree, pull request, the action `next` last
printed, and its live delegate's host id and checkout head; everything the program depends on
outside its folder, such as a credential store item, an allow rule, an operator tool, or a local
database; and what the next session reads first. A new session reads `## Now`, then runs
`next`. If `next` prints a launch for a stage whose delegate the host still shows, bind that
delegate to the printed attempt.

## Waiting

The program waits, with `series.mjs wait <reason> "<pending action>"`, in these cases and no
others, and every question to the user runs `wait` first. A wait about one stage takes `--stage
<id>`, so only it and the stages after it wait: run `next` again, hand the other stages' work to
background delegates, then ask and end the turn. A wait without `--stage` holds the whole
program.

- A login expired for `gh`, `git`, or a production command. `series.mjs` sets this itself and
  exits 3; for a step of your own, `wait auth` with the exact command that failed. Ask the user
  to restore access, never skip the check.
- The host refused an action the authorization covers: `wait permission` with the exact action
  and the allow rule that would let it through. Never route around the refusal with another
  tool.
- A decision the approved program did not settle: the code contradicts the spec, a gate
  decision turns out wrong, or a stop-list item comes up outside what the spec sets.
- A review only a person can give, or an `ask` from `next`.

Before the turn ends, the stage's run log and `program.json` both hold what is done. Once the
user answers, run `resume --stage <id>` for the stage the answer is about, or plain `resume`,
then `next`, before repeating any action. `next` reads GitHub and production first, so a merge
that went through before the wait is recorded, not run twice. Time spent waiting does not count
against the timeout. The user repaired a failed stage outside the program, by a redeploy or a
migration per the rollback policy, or accepts a merge at a head the program did not verify:
`resume --recheck <stage>`. The user chose a fix forward: `resume --stage <stage>`, then cut the
branch the question named.

## Failure

A red check, a failed migration, a production still on an older commit, and a check that does
not pass before the timeout all leave the stage open, and a check that cannot decide counts as
failed. `next` turns a failed production check into `fix-forward`, at most twice per stage. It
asks instead for a deploy that never picked up the merge (a pipeline problem, not a code one),
a failed migration, a third failure, and a required check that was skipped. A 401 from a
production check is a failed check; only a command-line login that is gone is a lost login. No
down migration and no destructive rollback runs on its own: when the program asks, offer the
project's own rollback policy from its docs or `AGENTS.md`.

## Report

`series.mjs report` exits 0 only when every stage is done with its evidence. Paste its output
into the series log's **Checks**, then set the series log's `Status. done`.
