<div align="center">

# oner

**Oneshot every task, from a quick fix to a big feature or a whole product.**

oner is an autopilot for your coding agents. Say what you need in plain words, and they plan
it, build it, test it in the running app, get it reviewed, and ship it. They stop to ask only
when a decision is really yours.

Claude Code · Codex · Cursor · Gemini CLI · GitHub Copilot CLI · OpenCode · Grok Build

[Install](#install) · [How it works](#how-it-works) · [All skills](docs/skills.md)

</div>

## How it works

Write tasks the way you would tell a colleague: "the checkout button does nothing on mobile",
"add CSV export to the reports page". Then go do something else.

```mermaid
flowchart LR
    you(["💬 You"]) --> main["Main agent"]

    main --> t1
    main --> t2["Task 2"]
    main --> t3["Task 3"]
    main --> t4["Task 4"]
    main -.-> tn["…"]

    subgraph t1 ["Task 1"]
        direction LR
        plan["Plan"] --> s1["Step 1"]
        plan --> s2["Step 2"]
        plan -.-> sn["…"]
        s1 & s2 & sn --> test["Tests +<br/>check in the app"]
        test --> review["Second opinion"]
    end

    t2 --> d2["…"]
    t3 --> d3["…"]
    t4 --> d4["…"]

    t1 & d2 & d3 & d4 --> prod(["🚀 Production"])
    tn -.-> prod
```

The main agent gives every task its own agent, so many tasks move at once and your chat stays
free. That agent plans the work and hands the steps of the plan to agents of its own. When the
code is ready, it runs the tests, opens the app and checks the result there, and asks
models from other vendors for a second opinion. It fixes what they find, then merges, deploys,
and checks that production works.

Out of the box it stops one step earlier, at a pull request ready to merge. One setting lets it
ship on its own.

## When it asks you

Rarely. It stops only for things that are hard to undo or are not its call: deleting data,
anything with payments, who gets access, a new paid service. Until you answer, nothing merges.
Everything else it decides on its own and lists in the report, so you can overturn a choice
later.

Tell it you are away, and it keeps going with the permissions you already gave.

## Install

Ask your coding agent:

> Set up oner: clone https://github.com/nk-o/oner and follow its INSTALL.md.

It asks you four short questions and sets up every agent on your machine with the same rules and
skills. They stay in sync from then on.

Runs on macOS and Linux, and on Windows inside WSL. Needs Node 20 or newer, git, and the GitHub
CLI `gh`.

## Day to day

- **Panel.** Run `oner` to see what waits on you across agents and pull requests, and to
  change settings.
- **Updates.** The agent offers a new version once a day. Nothing changes until you agree.
- **Your own rules and skills.** Put them in `local/`. They are added to the shared ones and
  stay out of git.

## Good to know

This is the set our team uses every day, published as it is. It changes whenever an agent
handles a real task worse than it should, so an update can change how things work. Take what
helps.

## Learn more

- [How it works inside](docs/how-it-works.md): the build, where files go for each agent, and
  what outside reviewers receive.
- [All skills](docs/skills.md), and how to run the steps by hand.
- [Releases](docs/oneshot.md): when a task stops at a pull request and when it deploys.
- [Credits](docs/credits.md): where each skill came from.

oner started from the skills by [Lauren Tan](https://github.com/cursor/plugins/tree/main/pstack)
and [Matt Pocock](https://github.com/mattpocock/skills), and many of ours are still based on
theirs.

## License

MIT, see [LICENSE](LICENSE). Parts adapted from other projects keep their own licenses, listed
with their copyright in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
