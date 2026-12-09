# Credits


Skills and rules that started elsewhere keep only the parts that worked in practice, rewritten to
the rules in `AGENTS.md`.

| Source | What came from it |
| --- | --- |
| [mattpocock/skills](https://github.com/mattpocock/skills) | `grilling`, `codebase-design`, and the architecture kind of `improve-code` (upstream `improve-codebase-architecture`); `diagnose`, from `diagnosing-bugs`; the logic branch of `prototype`; the information-access, tool-cost, and unwired-check lessons in `reflect`, from `retro`; the call tree and rollback note in `pr`; `writing-for-agents` in this repository's `.claude/skills` |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) | `blast-radius` and the evidence rungs in `AGENTS.md`; `model-check`, from `create-formal-verification-skill`; the **Shaping code** principles in `AGENTS.md`; `reflect`; the `verify-<app>` skill `worktree-setup` writes, from `create-verification-skill`, with its CLI and feature map from Lauren Tan's Control Glass; **Mistakes that recur** in `AGENTS.md` and the recurrence kind of `improve-code`, from the same talk; the multi-model review in `external-review`, from `interrogate`; four technical-prose patterns in `humanizer`, from `unslop`; the comment keep list in `AGENTS.md` and `deslop`, from `no-comments` |
| [cursor/plugins](https://github.com/cursor/plugins) `cursor-team-kit` | the diff scope, behavior rule, and guards kind of `deslop`, from `deslop` |
| [garrytan/gstack](https://github.com/garrytan/gstack) | the relaxed-gate rule in `AGENTS.md` and `deslop`'s criteria, from `review/gate-integrity.md`, with the Gate edits line in `prod-review`; the attacker-input rule in `prod-review`.s access pass, from `cso`; the production check and the revert by merge shape in `pr-wait`, from `canary` and `land-and-deploy`; the surface map, attacker-reach rule, and sibling search of `improve-code`.s security kind, from `cso`; the test kind's copied-scaffolding and test-only-caller rows, from `test-audit`; the round loop of `improve-ui`, from `design-review`: a baseline, one look per round, a revert on a new page error, a stop after repeated reverts, and claims left to the user |
| [obra/superpowers](https://github.com/obra/superpowers) | the test bar in `AGENTS.md`, from `writing-good-tests` |
| [blader/humanizer](https://github.com/blader/humanizer) | `humanizer`, built on Wikipedia's "Signs of AI writing" |
| [emilkowalski/skills](https://github.com/emilkowalski/skills) | `prototype`; the field map, catalog, and failure signatures in `break-it` |
| [t3dotgg/tstack](https://github.com/t3dotgg/tstack) | `pr-wait`, from `babysit-pr` and its `pr-wait` script; `stale-pr`, from `modernize`; the original unattended mode, from `full-send`; the extra review round for security, access, data loss, and concurrency in `oneshot`, from `sol-loop`; the secrets check in `pr`, from `file-pr` |
| [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | The rendered interaction checks and compositing hint caveat in `design-review` |
| [shadcn/improve](https://github.com/shadcn/improve) | the name of `improve-code`, its one table across kinds of finding, and its ledger of rejected findings |
| [anthropics/skills](https://github.com/anthropics/skills) | `frontend-design`, extended with a branch for screens inside an existing product; the fresh-reader check in `docs`, from `doc-coauthoring` |
| [pbakaus/impeccable](https://github.com/pbakaus/impeccable) | `refine` and its five directions; the cases in `break-it`, from its `harden`; the product UI rules, templated habits, and bounded screenshot rounds in `frontend-design`; the P0 to P3 levels and per-change verdicts in `improve-ui` |
| [juliusbrussee/caveman](https://github.com/juliusbrussee/caveman) | `commit-message`, from `caveman-commit` |
| [Dammyjay93/interface-design](https://github.com/Dammyjay93/interface-design), [ibelick/ui-skills](https://github.com/ibelick/ui-skills) | the concentric radius and symmetric padding rules, tabular figures, and structural skeletons in `frontend-design`'s product basics |
| Diátaxis, the Google, Microsoft, and GitLab documentation style guides, GitHub Docs' screenshot guidelines, Shopify's release-notes rules | the article types, procedure rules, screenshot rules, and metadata limits in `docs` |
| Anthropic's prompting guides for Opus 5, Opus 5.5, and Fable 5.1 | the writing and reporting rules in `AGENTS.md`, and the named design defaults in `frontend-design` |

These skills ran beside ours for a while and were later removed: `brainstorming`,
`requesting-code-review`, `receiving-code-review`, and `verification-before-completion` from
[obra/superpowers](https://github.com/obra/superpowers); `tdd`, `to-prd`, `to-issues`, and
`zoom-out` from [mattpocock/skills](https://github.com/mattpocock/skills); `copywriting` and
`copy-editing` from [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills);
`documentation-writer` from [github/awesome-copilot](https://github.com/github/awesome-copilot);
the upstream `improve` from [shadcn/improve](https://github.com/shadcn/improve), which
`improve-code` replaced; and `find-skills` from [vercel-labs/skills](https://github.com/vercel-labs/skills).

