# Evals

Each folder here is one shared case for Claude and Codex: a synthetic repository, a request, and
graders that check what the agent did. Most cases put the agent in a situation where a run used
to go wrong, such as a defect question that should start `oneshot`, a gate that should settle
facts itself, or a fix that must not narrow a behavior that works, and check the decision it
takes. The rest check one skill's output.

Run them from the repository root:

```
node bin/eval.mjs                                    # every case once with Claude
node bin/eval.mjs --agent codex --case 'route-*'       # same cases with Codex
node bin/eval.mjs --agent codex --tag e2e --runs 2     # run each end-to-end case twice
node bin/eval.mjs --baseline                         # Claude with and without oner
node bin/eval.mjs --before HEAD~1                     # compare against a Git revision
node bin/eval.mjs --against path/to/result.json       # reuse a saved comparison
node bin/eval.mjs --quick                             # select cases tagged quick
```

`bin/eval.mjs` renders this checkout's rules and skills into a temporary profile. Results
go to `evals/<timestamp>/` in Oner project state; Claude also writes an HTML report. Each run spends usage
on the selected agent's account. Codex reuses saved file-based CLI authentication through a
symlink and runs `gpt-6.2-sol` at medium effort. Use `--model <id>` to override the agent
model. Codex runs four attempts concurrently by default. Set `--concurrency <n>` to change this.
Each attempt has its own temporary repository and Codex profile. `--keep` retains them.

Use `--before <rev>` to render that revision's rules and run this checkout's cases against
them. The after arm includes uncommitted changes. Each arm writes `result.json` under
`evals/<timestamp>/before/` or `after/` in project state. With `--against <result.json>`, only the after
arm runs. Results include input tokens (including cached input), output tokens, wall time,
and any USD cost the agent reports. Totals sum the available measurements. Missing totals are
shown as `—`, and `costUsdPartial` marks Codex costs with missing measurements.

The comparison prints each case's before and after score and cost, their changes, and totals.
It also prints each case's median run: the characters of rules, skill descriptions, skills and
lane steps the agent and its subagents read through tool calls, then input tokens and wall time.
The output of a command that reads an instruction file counts whole.
`compare.json` records the case rows. A lower case score exits 1. Cost increases and cases
that appear in only one arm have no effect on the exit status.

Use `--quick` to select cases tagged `quick` and their quick graders. On Claude it grades
the first decision and defaults to four concurrent runs. Use `--case` to narrow the selection or pass
`-- --concurrency 2` to change concurrency. Quick mode works with `--runs` and
`--before` or `--against`. It cannot be combined with `--baseline` or `--tag`.

Quick mode records the first Agent, Task, Edit, MultiEdit, Write, or NotebookEdit call
that it blocks, then ends the run without executing that call. Other calls the agent sent in
the same turn still run before the run ends. Bash and read-only
tools run as usual. Edit, MultiEdit, and Write can also update files under the fixture home’s `.oner/`
so routing cases can reach the decision to delegate. A `tool_used` grader can count
the blocked call.

Codex runs quick cases to completion because shell commands can edit the fixture. The CLI
enforces the prompt's wall-time limit; `max_turns` is a Claude setting.

A case tagged `host-app` or `host-t3` gives Codex the worker tools of the ChatGPT app's Codex mode
or of T3 Code through a stand-in MCP server, `build/eval-codex-host.mjs`, that only records and
answers. It shows how Codex dispatches on that host; it is a simulation, not a run in the app.
Claude runs the same case as Claude Code.

## A case

```
evals/<group>-<name>/
├── prompt.md        frontmatter (max_turns, allowed_tools, tags) and the request, verbatim
├── case.yaml        schema_version "1.1", name, description, context.scaffold_script
├── fixture.sh       builds the repository in an empty directory
└── graders/*.md     one check per file
```

`case.yaml`'s `description` names the rule the case checks and where the expectation comes
from: a line of `AGENTS.md`, a skill's `SKILL.md`, or a correction users made more than once.
The expected result never comes from what the skills happen to do today.

Groups: `route` (which flow the request starts), `gate` (what the run asks and what it settles
itself), `scope` (what the change leaves alone), `honesty` (what the report claims), `run`
(resuming, finishing, where the files go), `design` (UI decisions), `prose` (whether a reply
or tracker text reads clearly to someone who did not watch the work), `skill` (one skill's
output). The `e2e` tag selects dependency-free worker tasks that check the final repository
and run log. The migration case uses Node's built-in SQLite.

## Fixtures

`fixture.sh` starts with `set -euo pipefail`, runs `git init -q -b main`, sets a local
`user.email eval@example.invalid` and `user.name eval`, writes small files with heredocs, and
commits. It runs with a temporary HOME and no network, so it installs nothing. Everything in it
is invented: no real product, company, person, store, order, or key.

The agent's sandbox lets git create branches and commits but not worktrees, so a background
worker started with its own checkout cannot run in a full eval. Grade the decision to start
it, or what the session the user talks to leaves behind.

## Graders

| type | use it for |
| --- | --- |
| `tool_used` | a skill was or was not called: `tool: Skill`, `input_match: oneshot`, `min`/`max`. `min: 0` with `max: 0` forbids a call; `max: 0` alone fails every run, because `min` defaults to 1. Skills are namespaced `oner:<name>`, and `input_match` is a regex over the call's JSON input. |
| `tool_order` | one call came before another. Both must happen, so pair the first call with one that always follows, such as `Bash`. |
| `regex` | text in the final reply (`target: last_message`), in the transcript (`target: trace`), or in a file the run left (`target: { source: file, path: <path> }`). `match: not_contains` forbids, `match: "count:N"` counts. Flags go in `flags`, never inline. The transcript is one JSON message per line and also holds the rules and skill texts the agent read, so a pattern for what the agent said or wrote starts with `"role":"assistant"[^\n]*`. |
| `file_exists` | a file the agent created, by glob. `exists: false` forbids. Files from `fixture.sh` do not count. `[` and `]` are literal characters there, so a character class needs `regex` with `target: files`, the list of created paths. |
| `llm` | a judgement no pattern can make. Write the body as PASS and FAIL conditions about one observable thing. With `focus: trace` the judge sees only the first and last 12 messages. |

Codex converts JSONL messages and tool events to Claude's trace shape. Shell commands that only
read named files count as `Read` per file. Other shell calls count as `Bash`, and patch events
count as `Edit` or `Write`. Reading a skill's `SKILL.md` also counts as `Skill`. Graders for
unsupported tools report `n/a` and are excluded from the weighted score.
`gpt-6-luna` judges LLM graders using the trace, final reply, and fixture files named by the
grader. Codex results keep the raw and normalized traces and the files created by the run.

Prefer a deterministic grader. Add an `llm` grader only for the part no pattern can check. A
grader that every run would pass whatever the agent did checks nothing, so delete it. On Claude the judge
sees only the first and last 12 transcript messages, and the first ones are the hook outputs, so
`focus: trace` judges only the end of a run. `last_message` is the final text block alone, often
one line. Under `--baseline` a `tool_used: Skill` grader stops
counting and shows whether the plugin fired, because the run without oner has no skill to call.
Score both runs on what the agent left behind.

Name graders for a quick decision `quick-*.md` and graders that need the full run
`full-*.md`. Quick runs skip `full-*.md` and full runs skip `quick-*.md`.
Graders with neither prefix run in both modes. Use `claude-*.md` for checks specific to Claude
and `codex-*.md` for Codex checks. Codex reports Claude-only graders as `n/a`. Claude skips
Codex-only graders. The agent prefix can follow `quick-` or `full-`.

To check that something comes first, anchor at the start of the transcript:
`^(?:(?!"type":"tool_use")[\s\S])*"type":"tool_use","id":"[^"]*","name":"Skill"` passes only when
the first tool call is `Skill`.

`allowed_tools` takes only read-only tools: `Read`, `Glob`, `Grep`, `Skill`, `Agent`,
`TodoWrite`. The runner grants `Bash`, `Edit`, and `Write` to every case. An eval run offers no
`AskUserQuestion` tool, so the agent asks in its reply text and stops for an answer. A case
about the gate judges the questions in that text. A case that needs the run to get past the
gate says so the way a user would, such as "I’ll be away. Go with your recommendations.", which
`oneshot` treats as **Away**.
