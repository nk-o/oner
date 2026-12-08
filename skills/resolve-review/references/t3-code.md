# PR feedback in T3 Code

If native PR tools are absent, go directly to [CLI context](../SKILL.md#cli-context).
Otherwise read the target PR with `pull_request_read`, including `checks`, `threads`, and `comments`.
Pass repository and number for a cross-repository PR. Read further pages for unresolved
threads. When taking on fixes, follow [PR linking](../../pr/references/t3-code.md).

Read failed checks with `ci_logs`. Use `ci_rerun` for an authorized rerun and
`pull_request_respond` for authorized replies and bot-thread resolutions.
