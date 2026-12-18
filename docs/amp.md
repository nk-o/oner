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
node bin/amp-skills.mjs publish --scope workspace --push   # amp/skills, for every member
node bin/amp-skills.mjs publish --scope personal --push    # local/amp/skills, Nikita's own
```

`--with-shared` adds `amp/skills` to the personal scope, to try a change there before the
workspace gets it; publish personal again without it once the workspace has the change, so the
two repositories do not hold the same skill. The command clones the hosted repository with
`amp clone` into `.amp-skills/<scope>/` (ignored by Git; a repository that does not exist yet is
created by the first push, after `amp git-setup`), replaces the skills Oner published there before (listed in `.oner-managed.json` in that
repository), keeps skills someone added in Amp settings, refuses a same-named skill it did not
publish, commits, and pushes. New threads load the push; an open thread loads it after Reload
Configuration. Without `--push` it commits and stops, for a look at the diff first.

The rules go to Amp's Global AGENTS.md setting, which only an Amp tool can write.
`node bin/amp-skills.mjs guidance --scope workspace` prints the shared rules and `--scope
personal` the personal ones (`--with-shared` adds the shared rules, at most 8,000 characters); an agent sets it with `manage_amp`, settings update,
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

wp-env needs Docker. The orb image ships dockerd but expects systemd to start it, and the
`nikita-macbook` provider runs orbs in Apple `container` with `sleep` as PID 1. The provider's
`~/.amp-orbs/dispatch.sh` therefore:

- starts each orb with `--cap-add ALL`;
- on every spawn, as root: remounts `/proc/sys` writable, sets `native.cgroupdriver=cgroupfs` in
  `/etc/docker/daemon.json`, installs the Compose plugin once, and starts dockerd;
- before pause and delete, stops Docker's containers and dockerd and removes its cgroups,
  because `container stop` cannot kill Docker's nested cgroup.

A proof orb thread cloned Redirect TXT, ran `wp-env start` (2m57s with a cold image pull),
PHPUnit (`OK (44 tests, 177 assertions)`), a redirect over HTTP, and the admin screen in the
orb's browser, then stopped wp-env. So WordPress work runs in orbs; a runner is the fallback when
`docker info` fails.

Security trade-off: `--cap-add ALL` and a writable `/proc/sys` let code in the orb act as root
over its own VM's kernel (sysctls, mounts, devices). Apple `container` gives every orb its own
lightweight VM, so this does not reach the Mac or other orbs, but an orb is no longer confined
inside that VM. Code from a repository an orb clones runs with that power. Providers that share
one kernel between orbs, such as Docker on Linux, should not copy these flags.
