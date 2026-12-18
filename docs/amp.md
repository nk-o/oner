# Oner in Amp

Amp gets its own, smaller set, copied as it is without the build, so it carries no `{{...}}`
tokens and reaches nothing outside the checkout except through Amp tools and MCP servers.
`node bin/amp-skills.mjs check --offline` enforces that and Amp's limits, and
`tests/amp-skills.test.mjs` runs it.

## Three layers

| Layer | Lives in | Reaches Amp as |
| --- | --- | --- |
| Oner | `amp/AGENTS.md` and `amp/skills/` in this repository: rules and skills that fit any team | Workspace Global AGENTS.md, first part; workspace skills |
| Team | The directory `amp.overlay` names in Oner's config: its `AGENTS.md` and `skills/` | Workspace Global AGENTS.md, after Oner's rules, winning where they differ; workspace skills |
| Personal | Amp itself, no repository | Personal Global AGENTS.md and personal skills, edited in Amp settings |

A team keeps its overlay in its own private repository. Pointing `local.repository` at it makes
the build clone it into `local/`, and `"amp": { "overlay": "local/amp" }` then names its `amp/`
directory. Without `amp.overlay`, the workspace gets Oner's layer alone. The Oner layer holds no
reply language, product, or customer specifics; those belong to the team layer.

Personal skills live in the Amp-hosted personal skills repository and nowhere else: edit them in
Amp settings, or `amp clone user-skills <dir>`, commit, and push. Oner does not publish there.

## Updating rules and skills

After pulling Oner or the team repository:

```
node bin/amp-skills.mjs publish --push      # workspace skills: amp/skills plus the overlay's skills
node bin/amp-skills.mjs check               # compares the hosted skills with the sources
```

`publish` clones the workspace skills repository with `amp clone` into `.amp-skills/workspace/`
(ignored by Git; a repository that does not exist yet is created by the first push, after
`amp git-setup`), replaces the skills Oner published there before (listed in
`.oner-managed.json`), keeps skills someone added in Amp settings, refuses a same-named skill it
did not publish, commits, and pushes. Without `--push` it commits and stops, for a look at the
diff first. New threads load the push; an open thread loads it after Reload Configuration.

Amp has no command or public API that writes Global AGENTS.md, so `publish` also writes the
composed workspace text (Oner's rules, then the overlay's) to `.amp-skills/workspace-guidance.md`
and stops there. Setting it is one request to an Amp thread, which has `manage_amp`:

> Set the workspace Global AGENTS.md from .amp-skills/workspace-guidance.md, then run
> `node bin/amp-skills.mjs check --guidance` with the current setting saved to a file.

`node bin/amp-skills.mjs guidance` prints the same text. Amp keeps at most 8,000 characters, and
`check` refuses a longer composition.

`check` without `--offline` also clones both hosted repositories and reports drift: a skill that
is missing, extra, or differs from its source, a personal skill that hides a workspace skill of
the same name, and, with `--guidance <file>` holding the current setting, workspace guidance that
differs from the composed text. Workspace guidance does not reach Task subagents, so a rule a
subagent must follow, such as how to read pages with customer data, also lives in the skill it
uses.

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
