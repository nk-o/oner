# Pull requests in T3 Code

Use the listed native PR tools to create, read, list, update, and close PRs. Use the
target repository and PR number when working across repositories. If native tools are
absent, use the CLI instructions in [Pull request description](../SKILL.md).

Push the branch with `git push` before calling `pull_request_create`. When the tool has to push
the branch itself, T3 can hold the call until the user approves running the repository's git
hooks, and in a delegated thread nobody sees that request. On a branch already pushed, the
tool opens the PR at once.

`pull_request_create` links the PR it returns. When taking over an existing PR or after
pushing to one, make `link_pull_request` with its full URL the next call. For a stack,
link every layer with `link_pull_requests`. Report a linking failure. Skip read-only reviews.

For media, use already uploaded URLs in the native body. Use the CLI attachment workflow
if native PR tools are absent or the active client's rules permit it as an attachment fallback.
If the client requires the native tool and there is no attachment input, keep the local
captures, create or update the PR without local image links, and report their paths.

## Link a delegated PR

Links are stored per thread. From the parent thread, call `link_pull_request` with the full
PR URL returned by the worker, even if the worker has already linked it in its own thread.
For several PRs, use `link_pull_requests` with every URL, including each stack layer. An
existing link counts as success. Report any links the tool could not add.
