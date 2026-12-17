# Oner in Amp

Amp gets its own, smaller set: `amp/skills/` (shared) and `local/amp/skills/` (personal, from
the `local.repository` checkout), plus the rules in `amp/AGENTS.md` and `local/amp/AGENTS.md`.
The build does not render them; they are copied to Amp as they are, so they carry no `{{...}}`
tokens and reach nothing outside the checkout except through Amp tools and MCP servers.
`node bin/amp-skills.mjs check` enforces that and Amp's hosted repository limits, and
`tests/amp-skills.test.mjs` runs it.

## How Oner installs and updates skills in Amp

Amp loads personal and workspace skills from Git repositories it hosts, in every thread, orb,
runner, and Puck. Publishing is a push there:

```
node bin/amp-skills.mjs publish --scope personal --push    # Nikita's personal skills
node bin/amp-skills.mjs publish --scope workspace --push   # every member of the workspace
```

The command clones the hosted repository with `amp clone` into `.amp-skills/<scope>/` (ignored
by Git), replaces the skills Oner published there before (listed in `.oner-managed.json` in that
repository), keeps skills someone added in Amp settings, refuses a same-named skill it did not
publish, commits, and pushes. New threads load the push; an open thread loads it after Reload
Configuration. Without `--push` it commits and stops, for a look at the diff first.

The rules go to Amp's Global AGENTS.md setting, which only an Amp tool can write.
`node bin/amp-skills.mjs guidance --scope personal` prints the text (shared rules plus the
personal ones, at most 8,000 characters); an agent sets it with `manage_amp`, settings update,
key `global_agent_guidance`, or `workspace_global_agent_guidance` for `--scope workspace`.

An update in Oner reaches Amp when someone runs the publish command after pulling, or, once the
repository has CI, from a release job that runs it with an Amp service account's token.

## Why a hosted skills repository

- **An Amp plugin** could carry skills only as `<plugin>:<skill>` names and plugins do not load
  in Puck; it adds a code runtime the skills do not need.
- **The oner-cloud MCP server** could serve skills, but Amp marks MCP skills untrusted and reads
  their files through the skill tool rather than from disk, so `ext-review.sh`, `wt.sh`,
  `pr-wait.mjs`, and the docs scripts could not run.
- **Local copies** (`~/.config/amp/skills`) exist on one machine only, so orbs never see them,
  and they mask the hosted set on that machine. Remove them once the hosted set works.

## Where WordPress work runs

wp-env needs Docker. In an orb on the `nikita-macbook` provider dockerd does not start as the
provider runs today: the container needs `--cap-add ALL`, a writable `/proc/sys`, the
`cgroupfs` driver instead of systemd in `/etc/docker/daemon.json`, and the Compose plugin.
With those four, `wp-env start` reached a working site in 2.5 minutes. Until the provider's
`dispatch.sh` grants them, the `worktree` skill's WordPress reference sends wp-env work to a
runner.
