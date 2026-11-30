# Pull requests in T3 Code

Use the listed native PR tools to create, read, list, update, and close PRs. Use the
target repository and PR number when working across repositories. If native tools are
absent, use the CLI instructions in [Pull request description](../SKILL.md).

`pull_request_create` links the PR it returns. When taking over an existing PR or after
pushing to one, make `link_pull_request` with its full URL the next call. For a stack,
link every layer with `link_pull_requests`. Report a linking failure. Skip read-only reviews.

For media, use already uploaded URLs in the native body. Use the CLI attachment workflow
if native PR tools are absent or the active client's rules permit it as an attachment fallback.
If the client requires the native tool and there is no attachment input, keep the local
captures, create or update the PR without local image links, and report their paths.
