# Skills

You rarely need these by name: describe the task in plain words and the agent picks the skill. This page lists them for when you want to see what is there, or run the steps yourself.

## All skills

| Stage | Skill | What it does |
| --- | --- | --- |
| Plan | `/brainstorm` | checks an idea against the code that exists and settles the decisions it can |
| | `/spec` | turns a settled discussion into a staged plan, and a spec when the size calls for one |
| | `/grilling` | questions a plan or decision you already have until its weak points show |
| | `/codebase-design` | vocabulary for designing a deep module or placing a seam |
| | `/improve-code` | sweeps the repository for modules worth deepening, mistakes that spread, bugs in the busiest code, security holes, and risky dependencies, then plans the rows you pick |
| Design | `/design-context` | reads the product's `DESIGN.md` and visual system before any UI work |
| | `/frontend-design` | builds UI that fits the product it lives in, checked on screenshots |
| | `/figma-design` | editable Figma screens with auto layout, variables, and components |
| | `/prototype` | working variants to choose from, with live controls for the values still open |
| | `/refine` | improves a working screen in one direction: polish, quieter, bolder, distill, or clearer copy |
| | `/motion-design` | purpose, timing, easing, and reduced motion for UI animation |
| | `/design-review` | checks hierarchy, readability, accessibility, and states on the rendered result |
| | `/improve-ui` | audits every screen a user reaches, fixes defects in rounds, and reports each change with a before and an after screenshot |
| Build | `/implement` | works through an approved plan until every task and criterion is done |
| | `/diagnose` | builds a command that fails on the bug first, then rules out causes until one is left |
| | `/humanizer` | removes AI tells from a blog post, a README, or other published copy |
| | `/changelog` | a release entry from commit history, keeping only what users would notice |
| | `/docs` | help articles with screenshots from the running product, published to Poise, GitBook, Mintlify, DocsPress, or Markdown in the repository |
| Check | `/prod-review` | reviews a change or shipped code by what it will do in production |
| | `/blast-radius` | what a change breaks outside its own diff, with the key safety fact proven by running code |
| | `/break-it` | runs a screen, endpoint, job, or command against the worst data and inputs it can get, and reports what breaks |
| | `/model-check` | drives a control or flow through every order of events up to a bound and names the shortest one that breaks |
| | `/green-repo` | runs the project's own checks in order and fixes failures until all pass |
| | `/resolve-review` | acts on a review in hand or a PR's open threads and failing checks: fixes what is real, refutes the rest |
| | `/external-review` | the same change reviewed by every provider turned on in `config.json` |
| Ship | `/oneshot` | one task from idea to open pull request |
| | `/lead` | an initiative of several pull requests, from a plan in the tracker to production |
| | `/commit-message` | a Conventional Commits message for the staged change |
| | `/pr` | a pull request title and body written for a person |
| | `/pr-wait` | watches a PR until checks and review bots are through, fixing and answering on the way, then watches the deployment after a merge it made |
| | `/stale-pr` | decides whether an old PR should be updated, reworked, or closed, and updates it |
| | `/issue-tracker` | keeps the tracker issue's status and checklist in step with the work |
| Upkeep | `/configure` | changes the language, agents, reviewers, or disabled skills, and applies updates |
| | `/worktree` | creates, tracks, and removes feature worktrees with their own ports |
| | `/worktree-setup` | prepares a repository for worktrees and writes its `verify-<app>` skill |
| | `/dev-tidy` | clears merged worktrees, stale dev servers, and old build caches from the machine |
| | `/reflect` | turns what went wrong in a session into rules, applied only on your approval |
| | `/deslop` | slims a project: narrating comments, tests that guard nothing, unreached code, and copied helpers go |
| | `/deslop --audit [path]` | reports evidence for cleanup candidates, unique tests, and gaps without editing the project |

An agent also loads a skill on its own when a task calls for it. `/deslop`,
`/external-review`, `/improve-code`, and `/improve-ui` are the exceptions
and run only when you start them.


## Running the steps by hand

The same work, one step at a time, for when you want to see each stage:

| Step | Command | What you get |
| --- | --- | --- |
| Isolate the work | `/worktree new <name>` | a worktree on a fresh branch, with its own dev port, env files, and dependencies |
| Think it through | `/brainstorm <idea>` | the idea checked against the real code, and every decision that can be settled now |
| Write it down | `/spec` | `plan.md`, plus `spec.md` when the work is big, each approved before the next |
| Build it | `/implement` | `plan.md` worked task by task, with each acceptance criterion checked in the product |
| Open the PR | `/pr`, then `gh pr create` | a title and body written for a person |
| Wait for CI and review | `/pr-wait` | the PR watched until it is ready, real defects fixed, every thread answered |
| Merge | `/pr-wait` | the PR merged once checks and review are through |
| Clean up | `/worktree finish` | the dev server stopped, the branch and worktree removed |

A one-file fix needs only `/worktree new`, the edit, `/pr`, the merge, and `/worktree finish`.
[docs/workflow.md](workflow.md) explains why planning takes three skills and how to prepare
a new project.

