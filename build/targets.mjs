// One entry per agent the build can write into. Adding an agent is a row here,
// not a branch in the installer.
//   instructions  where AGENTS.md goes
//   skills        where skills/ goes
//   sharesSkillsWith  an agent whose skills this one already reads; while that
//                 agent is on, this one gets no copy of its own, or every skill
//                 would be listed twice
//   agents        where agents/*.md go, and in which format (see build/install.mjs), or false
//   instructionBytes  the longest rules file the agent reads whole; longer rules go into
//                 numbered parts beside `instructions`
//   notOwn        entries in this agent's directory that do not show it is installed, because
//                 another agent or the build itself writes them
//   settings      the JSON file the build merges its own hooks and keys into, and its template
//   files         files the build renders into the agent's directory whole, by path there,
//                 from a template in this repository; an option can add more
//   links         paths an older checkout symlinked into the repo, taken over on migration
//   legacy        hook commands the old wiring registered, dropped on migration
//   vendor        the external-review provider this agent already is
//   trustNote     said whenever the build changes the hooks, when the agent must approve them
//   options       what each agent setting in config.json writes here, by OPTIONS name
// The skill and CLI come from Tencent/BrowserSkill (`bsk install-skill`), not from this
// repository. Its extension works in a background window without the per-connection
// "Allow remote debugging?" prompt that CDP tools trigger, so parallel sessions stay quiet.
const browserRule = (agent) =>
  '## Browser\n\n' +
  "To open or drive the user's own Chrome, use the `browser-skill` skill and its `bsk` CLI. It " +
  "works in a background Agent Window with the user's logins and runs sessions in parallel. Do " +
  'not use Claude in Chrome, the Codex Chrome plugin, or Computer Use for this. A page that needs ' +
  "no login can use the host's built-in browser, such as T3 Code's preview.\n\n" +
  `Start every session with \`--agent-name "${agent}"\`, \`--project\` set to the repository's ` +
  'directory name, and `--name` set to the task in a few words. The window overlay shows them, so ' +
  'the user can tell parallel agent windows apart.\n\n' +
  "On a page that lists customers, orders, or other people's records, read only hrefs or a URL " +
  'pattern through a filter that masks ids, and never print `bsk snapshot` or VOM text of the list.';

export const TARGETS = {
  claude: {
    label: 'Claude Code',
    cli: 'claude',
    defaultDir: '~/.claude',
    alwaysOn: true,
    instructions: 'CLAUDE.md',
    skills: 'skills',
    agents: { dir: 'agents', format: 'md' },
    settings: { file: 'settings.json', template: 'targets/claude/settings.json' },
    links: ['skills', 'agents', 'CLAUDE.md', 'settings.json'],
    legacy: ['"$HOME/.agents/skills/oneshot/hook.sh"'],
    vendor: 'claude',
    options: {
      browser: () => ({ rules: browserRule('Claude Code') }),
      noAttribution: () => ({ json: { 'settings.json': { attribution: { commit: '', pr: '' } } } }),
      noTelemetry: () => ({ json: { 'settings.json': { env: { DISABLE_TELEMETRY: '1' } } } }),
      autoCompact: (config) => ({ json: { 'settings.json': { autoCompactWindow: config.autoCompact } } }),
      guard: () => ({
        json: {
          'settings.json': {
            hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "{{repo_dir}}/bin/guard.mjs"', timeout: 5 }] }] },
          },
        },
      }),
    },
  },
  codex: {
    label: 'Codex',
    cli: 'codex',
    defaultDir: '~/.codex',
    instructions: 'AGENTS.md',
    skills: 'skills',
    agents: { dir: 'agents', format: 'codex-toml' },
    settings: { file: 'hooks.json', template: 'targets/codex/hooks.json' },
    trustNote: 'In Codex, run /hooks once and trust the changed hooks; Codex skips a hook until then.',
    links: ['skills', 'AGENTS.md'],
    legacy: [],
    vendor: 'codex',
    options: {
      browser: () => ({ rules: browserRule('Codex') }),
      guard: () => ({
        json: {
          'hooks.json': {
            hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "{{repo_dir}}/bin/guard.mjs" --host codex', timeout: 5, statusMessage: 'oner: guard against destructive commands' }] }] },
          },
        },
      }),
      noTelemetry: () => ({ toml: { tables: { analytics: { enabled: false } } } }),
      autoCompact: (config) => ({ toml: { keys: { model_auto_compact_token_limit: config.autoCompact } } }),
    },
  },
  cursor: {
    label: 'Cursor',
    cli: 'cursor-agent',
    defaultDir: '~/.cursor',
    // The Cursor CLI reads neither ~/.cursor/AGENTS.md nor ~/.cursor/rules, so
    // the rules reach it through the sessionStart hook, which reads this copy.
    instructions: 'agent-config/AGENTS.md',
    skills: 'skills',
    agents: { dir: 'agents', format: 'md' },
    settings: { file: 'hooks.json', template: 'targets/cursor/hooks.json' },
    options: {
      browser: () => ({ rules: browserRule('Cursor') }),
      noAttribution: () => ({
        json: { 'cli-config.json': { attribution: { attributeCommitsToAgent: false, attributePRsToAgent: false } } },
      }),
    },
    links: ['skills', 'AGENTS.md'],
    legacy: [],
    vendor: 'cursor',
  },
  gemini: {
    label: 'Gemini CLI',
    cli: 'gemini',
    defaultDir: '~/.gemini',
    instructions: 'GEMINI.md',
    skills: 'skills',
    agents: { dir: 'agents', format: 'md-plain' },
    settings: { file: 'settings.json', template: 'targets/gemini/settings.json' },
    notOwn: /^(antigravity.*|config|AGENTS\.md|GEMINI\.md|skills|agents|oner|settings\.json|\.agent-config-manifest\.json|\.DS_Store)$/,
    links: [],
    legacy: [],
    vendor: 'gemini',
  },
  antigravity: {
    label: 'Antigravity',
    cli: 'agy',
    // The app, the CLI, and the IDE all read this folder. Only the CLI reads ~/.gemini/skills.
    defaultDir: '~/.gemini/config',
    instructions: 'rules/oner.md',
    // Antigravity cuts a rules file at 24,000 bytes, frontmatter included.
    instructionBytes: 23500,
    skills: 'skills',
    // Without `tools` a subagent gets a read-only set.
    agents: {
      dir: 'agents',
      format: 'md-plain',
      extra: { subagent: true, mainAgent: false, tools: '[read_file, edit_file, write_file, run_command, manage_task, search_web]' },
    },
    settings: { file: 'hooks.json', template: 'targets/antigravity/hooks.json' },
    links: [],
    legacy: [],
    vendor: 'antigravity',
  },
  copilot: {
    label: 'GitHub Copilot CLI',
    cli: 'copilot',
    defaultDir: '~/.copilot',
    instructions: 'copilot-instructions.md',
    skills: 'skills',
    agents: { dir: 'agents', format: 'md-plain', ext: '.agent.md' },
    links: [],
    legacy: [],
    vendor: 'copilot',
  },
  opencode: {
    label: 'OpenCode',
    cli: 'opencode',
    defaultDir: '~/.config/opencode',
    instructions: 'AGENTS.md',
    skills: 'skills',
    sharesSkillsWith: 'claude',
    agents: { dir: 'agents', format: 'md-plain', extra: { mode: 'subagent' } },
    links: [],
    legacy: [],
    vendor: 'opencode',
  },
  grok: {
    label: 'Grok Build',
    cli: 'grok',
    defaultDir: '~/.grok',
    instructions: 'AGENTS.md',
    skills: 'skills',
    sharesSkillsWith: 'claude',
    agents: false,
    settings: { file: 'hooks/agent-config.json', template: 'targets/grok/hooks.json' },
    links: [],
    legacy: [],
    vendor: 'grok',
  },
  // Amp reads ~/.config/amp/skills before ~/.claude/skills, so its own copy masks the
  // Claude-shaped one instead of listing every skill twice. Amp loads no file subagents: the
  // agents are written for the dispatcher to put in a worker thread's prompt. Amp has no hook
  // settings; its plugins carry the session context and the guard.
  amp: {
    label: 'Amp',
    cli: 'amp',
    defaultDir: '~/.config/amp',
    instructions: 'AGENTS.md',
    skills: 'skills',
    agents: { dir: 'agents', format: 'md-plain' },
    files: { 'plugins/oner.ts': 'targets/amp/oner.ts' },
    links: [],
    legacy: [],
    vendor: 'amp',
    options: {
      browser: () => ({ rules: browserRule('Amp') }),
      guard: () => ({ files: { 'plugins/oner-guard.ts': 'targets/amp/oner-guard.ts' } }),
    },
  },
};

// Agent settings in config.json, and when each one writes its `options` entry.
export const OPTIONS = {
  browser: (config) => config.browser,
  noAttribution: (config) => !config.attribution,
  noTelemetry: (config) => !config.telemetry,
  autoCompact: (config) => config.autoCompact !== null,
  guard: (config) => config.guard,
};

// The levels Claude Code's --effort and `effort` frontmatter accept.
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

// external-review voices, their defaults, and the effort levels the settings page offers.
export const PROVIDERS = {
  cursor: { label: 'Cursor', cli: 'cursor-agent', defaults: { model: 'cursor-grok-4.6-low' } },
  grok: { label: 'Grok', cli: 'grok', defaultEnabled: false, defaultTimeoutMinutes: 20, defaults: { model: 'grok-4.7', effort: 'high' }, efforts: ['low', 'medium', 'high', 'xhigh'] },
  codex: { label: 'Codex', cli: 'codex', defaults: { model: 'gpt-6.2-sol', effort: 'medium' }, efforts: ['low', 'medium', 'high'] },
  claude: { label: 'Claude', cli: 'claude', defaults: { model: 'opus', effort: 'high' }, efforts: EFFORT_LEVELS },
  antigravity: { label: 'Antigravity', cli: 'agy', defaultEnabled: false, defaults: { model: 'gemini-4-neon', effort: 'high' }, effortInModelName: true, efforts: ['low', 'medium', 'high', 'xhigh'] },
};

// Providers `lead` hands stages to. The default tiers come from one measurement on three
// solved tasks, where Haiku and Luna missed required behavior, so `light` stays read-only.
export const EXECUTOR_TIERS = ['lead', 'build', 'light'];
const tiers = (lead, build, light) => ({ lead, build, light });
const voice = ({ label, cli, efforts }) => ({ label, cli, efforts });
export const EXECUTORS = {
  claude: { ...voice(PROVIDERS.claude), defaultEnabled: true, tiers: tiers({ model: 'opus', effort: 'high' }, { model: 'opus', effort: 'medium' }, { model: 'haiku', effort: 'high' }) },
  codex: { ...voice(PROVIDERS.codex), defaultEnabled: true, tiers: tiers({ model: 'gpt-6.3-astra', effort: 'high' }, { model: 'gpt-6.2-sol', effort: 'medium' }, { model: 'gpt-6-luna', effort: 'high' }) },
  grok: { ...voice(PROVIDERS.grok), defaultEnabled: false, tiers: tiers({ model: 'grok-4.7', effort: 'high' }, { model: 'grok-4.7', effort: 'high' }, { model: 'grok-4.7', effort: 'high' }) },
  cursor: { ...voice(PROVIDERS.cursor), defaultEnabled: false, tiers: {} },
  antigravity: { ...voice(PROVIDERS.antigravity), defaultEnabled: false, tiers: tiers({ model: 'gemini-4-neon', effort: 'high' }, { model: 'gemini-4-neon', effort: 'high' }, { model: 'gemini-4-hydrogen', effort: 'high' }) },
};

// Review bots a repository can run on its side, which pr-wait waits on (`wait`), also asks
// for a review (`request`), or ignores (`off`).
export const BOT_MODES = ['off', 'wait', 'request'];
export const REVIEW_BOTS = {
  claude: { label: 'Claude', trigger: '@claude review', default: 'wait' },
  cursor: { label: 'Cursor', trigger: '@cursor review', default: 'off' },
  codex: { label: 'Codex', trigger: '@codex review', default: 'off' },
};

// Stages of a oneshot run that a subagent carries. The agent's frontmatter holds
// `effort: {{effort_<stage>}}`, which the build fills from config.json. Claude
// Code reads that key; Codex receives model_reasoning_effort from the same value.
export const EFFORT_STAGES = {
  build: { label: 'Build', agent: 'oneshot-worker', default: 'medium' },
  review: { label: 'Review', agent: 'oneshot-reviewer', default: 'xhigh' },
};
