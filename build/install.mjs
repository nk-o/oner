import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { BuildError, loadConfig, TargetError } from './config.mjs';
import { hashInputs, renderFile, renderJson, tokenValues, walk } from './render.mjs';
import { EFFORT_STAGES, EXECUTOR_TIERS, EXECUTORS, OPTIONS, PROVIDERS, TARGETS } from './targets.mjs';
import { adaptSkill, checkSkillFrontmatter, checkSkillPaths, hostSkillPaths } from './skills.mjs';
import { mergeReviewPolicy, reviewPolicy } from './review-policy.mjs';
import { mergeTables, mergeTopKeys } from './codex-config.mjs';
import { syncLocal } from './local.mjs';
import { digest, projectState } from '../skills/oneshot/project-state.mjs';

const MANIFEST = '.agent-config-manifest.json';
// Build state is per checkout, so --auto in a worktree does not replace the main install.
export function buildStatePath(repo) {
  return join(projectState(repo), 'build', digest(realpathSync(repo)) + '.json');
}

// Builds every target in config and returns one report line per target that
// changed. With auto, nothing happens unless this checkout has built before and
// its inputs changed since. With unchanged inputs, auto retries only the agents
// the last build skipped, so the skip is reported again until it is fixed.
export function build(repo, config, { auto }) {
  const statePath = buildStatePath(repo);
  const stored = readJson(statePath);
  const state = stored?.[homedir()] ?? (stored?.hash ? stored : readJson(join(repo, '.build-state.json'))?.[homedir()]);
  if (auto && !state) return [];
  config ??= loadConfig(repo);
  const local = auto ? null : syncLocal(repo, config.localRepository);
  const hash = hashInputs(repo, config);
  if (auto && state.hash === hash && !state.skipped?.length) return [];
  const retryOnly = auto && state.hash === hash ? new Set(state.skipped) : null;

  const ctx = { repo, roots: rootCommits(repo) };
  const lines = local?.line ? [local.line] : [];
  const next = { hash, targets: {} };
  for (const [name, spec] of Object.entries(TARGETS)) {
    const target = config.targets[name];
    const say = (line) => line && lines.push(`${name}: ${line}`);
    const prevDir = state?.targets?.[name];
    if (retryOnly && !retryOnly.has(name)) {
      if (prevDir) next.targets[name] = prevDir;
      continue;
    }
    if (!target.enabled) {
      if (prevDir && prevDir !== target.dir) say(uninstallIfMine(ctx, spec, prevDir, 'disabled'));
      say(uninstallIfMine(ctx, spec, target.dir, 'disabled') ?? (auto ? null : `off (${target.dir})`));
      continue;
    }
    // Install at the new dir first, so a refusal there leaves the old install working.
    try {
      say(install(ctx, spec, target.dir, auto, config));
    } catch (err) {
      // An agent that is on only because its directory exists must not stop the
      // agents the user did turn on. Only a conflict in its own directory skips
      // it; a problem in the sources stops the build for every agent.
      if (!(err instanceof TargetError) || target.explicit || spec.alwaysOn) throw err;
      say(`skipped: ${err.message.replace(/\.?$/, '.')} Fix that and the next build installs it.`);
      (next.skipped ??= []).push(name);
      if (prevDir) next.targets[name] = prevDir;
      continue;
    }
    if (prevDir && prevDir !== target.dir) say(uninstallIfMine(ctx, spec, prevDir, 'moved'));
    next.targets[name] = target.dir;
  }
  const command = linkCommand(repo, auto);
  if (command) lines.push(`command: ${command}`);
  projectState(repo, { create: true });
  mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 });
  writeJson(statePath, next);
  return lines;
}

// Links ~/.local/bin/oner to this checkout's bin/oner.mjs. A link into another checkout
// that still exists, or a file that is not a link, is not ours to replace.
function linkCommand(repo, auto) {
  const binDir = join(homedir(), '.local', 'bin');
  const link = join(binDir, 'oner');
  const source = join(repo, 'bin', 'oner.mjs');
  if (!existsSync(source)) return null;
  const onPath = (process.env.PATH ?? '').split(':').includes(binDir);
  const hint = onPath ? '' : `; add ${binDir} to PATH to run it`;
  let current = null;
  if (lexists(link)) {
    if (!lstatSync(link).isSymbolicLink()) return `${link} is not a link, left as it is`;
    current = resolve(binDir, readlinkSync(link));
    if (current === source) return auto ? null : `up to date (${link})`;
    if (existsSync(current)) return `${link} links to ${current}, left as it is`;
  }
  try {
    mkdirSync(binDir, { recursive: true });
    const temp = `${link}.${randomBytes(4).toString('hex')}`;
    symlinkSync(source, temp);
    renameSync(temp, link);
  } catch (err) {
    return `could not link ${link}: ${err.message}`;
  }
  return `${current ? `relinked from ${current}, which no longer exists` : 'linked'} (${link})${hint}`;
}

function install(ctx, spec, dir, auto, config) {
  const manifestPath = join(dir, MANIFEST);
  const old = readJson(manifestPath);
  const takeover = old && old.source !== ctx.repo;
  if (takeover && existsSync(old.source)) {
    throw new TargetError(
      `${dir} was installed from ${old.source}. Build from there, or delete that checkout and build here again.`,
    );
  }

  const writes = optionWrites(spec, config);
  const outputs = renderOutputs(ctx, spec, dir, config, writes);
  const migrate = linksToMigrate(ctx, spec, dir);
  const settingsPath = spec.settings && join(dir, spec.settings.file);
  const settings = spec.settings ? readSettings(settingsPath) : null;
  const oldFiles = new Set(old?.files ?? []);
  const policyPath = spec.vendor === 'codex' ? join(dir, 'config.toml') : null;
  const policyBefore = policyPath && existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : '';
  let reviewed = policyBefore;
  let policyAfter = policyBefore;
  if (policyPath) {
    try {
      reviewed = mergeReviewPolicy(policyBefore, savedConsent(config));
      policyAfter = mergeTopKeys(mergeTables(reviewed, writes.toml.tables), writes.toml.keys, old?.toml);
    } catch (error) {
      throw new TargetError(`${policyPath}: ${error.message}`);
    }
  }

  const foreign = [...outputs.keys()].filter(
    (rel) => !migrate.includes(rel.split(sep)[0]) && !oldFiles.has(rel) && lexists(join(dir, rel)),
  );
  if (foreign.length) {
    throw new TargetError(
      `these already exist in ${dir} and this build did not write them:\n` +
        foreign.slice(0, 5).map((rel) => `  ${rel}`).join('\n') +
        (foreign.length > 5 ? `\n  and ${foreign.length - 5} more` : '') +
        '\nMove personal rules into local/AGENTS.md and personal skills into local/skills/, then build again.',
    );
  }
  const tokens = tokenValues(pathsFor(ctx, spec, dir, config), 'home', config);
  const template =
    spec.settings && renderJson(JSON.parse(readFileSync(join(ctx.repo, spec.settings.template), 'utf8')), tokens);
  const merged =
    spec.settings &&
    mergeSettings(settings.value, deepMerge(template, renderJson(writes.json[spec.settings.file] ?? {}, tokens)), old?.settings, spec.legacy);
  // Agent-owned files the options write keys into, beside the settings file. A
  // missing file is left for the agent to create.
  const extra = [...new Set([...Object.keys(writes.json), ...Object.keys(old?.json ?? {})])]
    .filter((file) => file !== spec.settings?.file)
    .map((file) => {
      const path = join(dir, file);
      const current = readSettings(path);
      if (!current.exists) return { file, path, changed: false, owned: {} };
      const result = mergeSettings(current.value, writes.json[file] ?? {}, { keys: old?.json?.[file] ?? {}, hooks: [] }, []);
      return { file, path, changed: canon(result.settings) !== canon(current.value), value: result.settings, owned: result.owned.keys };
    });

  // Nothing is written above this line, so a refusal leaves the target as it was.
  mkdirSync(dir, { recursive: true });
  // The settings link is not unlinked: the write renames a real file over it, so
  // there is no moment without a settings file.
  for (const rel of migrate) if (rel !== spec.settings?.file) unlinkSync(join(dir, rel));
  const settingsChanged =
    !!spec.settings &&
    (migrate.includes(spec.settings.file) || !settings.exists || canon(merged.settings) !== canon(settings.value));
  if (settingsChanged) writeJson(settingsPath, merged.settings);
  const policyChanged = policyAfter !== policyBefore;
  if (policyChanged) writeIfChanged(policyPath, Buffer.from(policyAfter), 0o600);
  for (const e of extra) if (e.changed) writeJson(e.path, e.value);
  const owned = {
    json: Object.fromEntries(extra.filter((e) => Object.keys(e.owned).length).map((e) => [e.file, e.owned])),
    toml: writes.toml.keys,
  };

  // Own the union first, so a run that dies midway finds its own half-written
  // files on the next run instead of refusing them as foreign.
  const newFiles = [...outputs.keys()].sort();
  const union = [...new Set([...oldFiles, ...newFiles])].sort();
  if (!old || takeover || canon(union) !== canon(old.files)) {
    writeJson(manifestPath, {
      version: 1,
      source: ctx.repo,
      files: union,
      settings: old?.settings ?? { keys: {}, hooks: [] },
      json: { ...old?.json, ...owned.json },
      toml: { ...old?.toml, ...owned.toml },
    });
  }

  let written = 0;
  for (const [rel, { data, mode }] of outputs) {
    if (writeIfChanged(join(dir, rel), data, mode)) written += 1;
  }
  let removed = 0;
  for (const rel of oldFiles) {
    if (outputs.has(rel)) continue;
    if (removeOwned(dir, rel)) removed += 1;
  }
  writeJson(manifestPath, { version: 1, source: ctx.repo, files: newFiles, settings: merged?.owned ?? { keys: {}, hooks: [] }, ...owned });

  const parts = [];
  if (takeover) parts.push(`took over from ${old.source}, which no longer exists`);
  if (migrate.length) parts.push(`replaced symlinks: ${migrate.join(', ')}`);
  if (written || removed) parts.push(`${written} written, ${removed} removed`);
  if (settingsChanged) parts.push(`${spec.settings.file} updated`);
  if (reviewed !== policyBefore) parts.push('config.toml saved consent updated');
  if (policyAfter !== reviewed) parts.push('config.toml settings updated');
  for (const e of extra) if (e.changed) parts.push(`${e.file} updated`);
  // Only a change to the hooks themselves needs approving again.
  if (spec.trustNote && merged && canon(merged.settings.hooks) !== canon(settings.value.hooks)) parts.push(spec.trustNote);
  return parts.length ? `${parts.join('; ')} (${dir})` : auto ? null : `up to date (${dir})`;
}

// Removes what the manifest in dir lists, when this checkout wrote it.
function uninstallIfMine(ctx, spec, dir, why) {
  const manifestPath = join(dir, MANIFEST);
  const old = readJson(manifestPath);
  if (!old) return null;
  if (old.source !== ctx.repo) return `${why}; ${dir} was installed from ${old.source}, left as it is`;
  let removed = 0;
  for (const rel of old.files) if (removeOwned(dir, rel)) removed += 1;
  const settingsPath = spec.settings && join(dir, spec.settings.file);
  const settings = spec.settings ? readSettings(settingsPath) : { exists: false };
  if (settings.exists) {
    const { settings: cleaned } = mergeSettings(settings.value, {}, old.settings, spec.legacy);
    if (canon(cleaned) !== canon(settings.value)) writeJson(settingsPath, cleaned);
  }
  if (spec.vendor === 'codex') {
    const policyPath = join(dir, 'config.toml');
    if (existsSync(policyPath)) {
      const before = readFileSync(policyPath, 'utf8');
      const after = mergeTopKeys(mergeTables(mergeReviewPolicy(before, ''), {}), {}, old.toml);
      if (after !== before) writeIfChanged(policyPath, Buffer.from(after), 0o600);
    }
  }
  for (const [file, keys] of Object.entries(old.json ?? {})) {
    const path = join(dir, file);
    const current = readSettings(path);
    if (!current.exists) continue;
    const { settings: cleaned } = mergeSettings(current.value, {}, { keys, hooks: [] }, []);
    if (canon(cleaned) !== canon(current.value)) writeJson(path, cleaned);
  }
  unlinkSync(manifestPath);
  return `${why}, ${removed} removed (${dir})`;
}

// The agent whose skills copy this target reads instead of one of its own, if any.
function skillsOwner(spec, config) {
  return spec.sharesSkillsWith && config.targets[spec.sharesSkillsWith].enabled ? spec.sharesSkillsWith : null;
}

function pathsFor(ctx, spec, dir, config) {
  const owner = skillsOwner(spec, config);
  return {
    skills_dir: owner ? join(config.targets[owner].dir, TARGETS[owner].skills) : join(dir, spec.skills),
    agents_dir: join(dir, spec.agents ? spec.agents.dir : 'agents'),
    repo_dir: ctx.repo,
    target_dir: dir,
  };
}

export function renderTarget(repo, config, name, dir, { absolute = false, local } = {}) {
  const spec = TARGETS[name];
  return renderOutputs({ repo, local, absolute }, spec, dir, config, optionWrites(spec, config));
}

// Map of target-relative path to { data, mode }.
function renderOutputs(ctx, spec, dir, config, writes) {
  const paths = pathsFor(ctx, spec, dir, config);
  const text = tokenValues(paths, ctx.absolute ? 'absolute' : 'tilde', config);
  const shell = tokenValues(paths, ctx.absolute ? 'absolute' : 'home', config);
  const localDir = ctx.local ?? join(ctx.repo, 'local');
  const render = (abs, rel) => renderFile(abs, rel.endsWith('.sh') ? shell : text);
  const out = new Map();
  for (const f of walk(join(ctx.repo, 'targets', 'references'))) {
    out.set(join('oner', 'session', f.rel), { data: render(f.abs, f.rel), mode: f.mode });
  }

  const disabled = new Set(config.disabledSkills);
  const core = walk(join(ctx.repo, 'skills'));
  const local = walk(join(localDir, 'skills'));
  const coreNames = new Set(core.map((f) => f.rel.split(sep)[0]));
  for (const f of local) {
    const skill = f.rel.split(sep)[0];
    if (coreNames.has(skill)) {
      throw new BuildError(`local/skills/${skill} has the same name as skills/${skill}. Rename the local one.`);
    }
  }
  // These modules are also entry points for installed skills that use private state.
  const runtime = new Set(['oneshot/project-state.mjs', 'oneshot/oner-home.mjs', 'oneshot/state-lock.mjs',
    // AGENTS.md links to it.
    'worktree/references/wordpress-plugins.md']);
  if (!disabled.has('dev-tidy')) runtime.add('worktree/wt.sh');
  const own = !skillsOwner(spec, config);
  for (const f of own ? [...core, ...local] : []) {
    if (disabled.has(f.rel.split(sep)[0]) && core.includes(f) && !runtime.has(f.rel)) continue;
    let data = render(f.abs, f.rel);
    if (f.rel.endsWith('.md')) {
      const markdown = data.toString('utf8');
      if (core.includes(f)) checkSkillPaths(readFileSync(f.abs, 'utf8'), join('skills', f.rel));
      else data = Buffer.from(hostSkillPaths(markdown, { tilde: text.skills_dir, home: shell.skills_dir }));
    }
    if (f.rel.split(sep).length === 2 && f.rel.endsWith('SKILL.md')) {
      checkSkillFrontmatter(data.toString('utf8'), f.rel);
    }
    if (core.includes(f) && f.rel.endsWith('SKILL.md')) {
      data = Buffer.from(adaptSkill(data.toString('utf8'), spec.vendor));
    }
    out.set(join(spec.skills, f.rel), { data, mode: f.mode });
  }
  if (out.has(join(spec.skills, 'external-review', 'SKILL.md'))) {
    out.set(join(spec.skills, 'external-review', 'providers.env'), {
      data: Buffer.from(providersEnv(config, spec.vendor)),
      mode: 0o644,
    });
  }

  out.set(join('oner', 'session', 'executors.md'), {
    data: Buffer.from(executorsTable(config.executors, config.assignments, config.effort)),
    mode: 0o644,
  });

  if (out.has(join(spec.skills, 'pr-wait', 'SKILL.md'))) {
    out.set(join(spec.skills, 'pr-wait', 'bots.json'), {
      data: Buffer.from(JSON.stringify(config.reviewBots, null, 2) + '\n'),
      mode: 0o644,
    });
  }

  for (const f of walk(join(ctx.repo, 'agents'))) {
    const data = render(f.abs, f.rel);
    const check = f.rel === 'oneshot-qa.md' || f.rel === 'oneshot-reviewer.md';
    if (check) {
      const { body } = parseAgent(data.toString('utf8'), f.rel);
      out.set(join('oner', 'session', f.rel), { data: Buffer.from(body), mode: f.mode });
      if (spec.vendor !== 'claude' && spec.vendor !== 'codex') continue;
    }
    if (!spec.agents) continue;
    const { dir: agentsDir, format, ext, extra } = spec.agents;
    if (format === 'codex-toml') {
      const name = f.rel.replace(/\.md$/, '.toml');
      out.set(join(agentsDir, name), { data: Buffer.from(codexAgent(data.toString('utf8'), f.rel, check)), mode: 0o644 });
    } else if (format === 'md-plain') {
      const name = ext ? f.rel.replace(/\.md$/, ext) : f.rel;
      out.set(join(agentsDir, name), { data: Buffer.from(plainAgent(data.toString('utf8'), f.rel, extra)), mode: 0o644 });
    } else {
      out.set(join(agentsDir, f.rel), { data, mode: f.mode });
    }
  }

  let instructions = `These rules are installed for ${spec.label}. If read from another host, use the session's actual host and available tools.\n\n` +
    render(join(ctx.repo, 'AGENTS.md'), 'AGENTS.md').toString('utf8');
  const personal = join(localDir, 'AGENTS.md');
  if (existsSync(personal)) instructions += '\n' + render(personal, 'AGENTS.md').toString('utf8');
  for (const rule of writes.rules) instructions += '\n' + rule + '\n';
  const consent = savedConsent(config);
  if (consent) instructions += '\n## Saved consent\n\n' + consent + '\n';
  for (const [rel, part] of instructionFiles(spec, instructions)) out.set(rel, { data: Buffer.from(part), mode: 0o644 });
  for (const [rel, template] of Object.entries({ ...spec.files, ...writes.files })) {
    out.set(rel, { data: render(join(ctx.repo, template), rel), mode: 0o644 });
  }
  return out;
}

// The rules as the files this agent reads them from. An agent with `instructionBytes` gets
// numbered parts, cut at a section heading, else at a blank line, else at a line break.
function instructionFiles(spec, text) {
  const limit = spec.instructionBytes;
  if (!limit) return [[spec.instructions, text]];
  const parts = [''];
  const cut = (piece, [at, ...finer]) =>
    Buffer.byteLength(piece) <= limit || !at ? [piece] : piece.split(at).flatMap((p) => cut(p, finer));
  for (const piece of cut(text, [/(?=^## )/m, /(?<=\n\n)/, /(?<=\n)/])) {
    if (parts.at(-1) && Buffer.byteLength(parts.at(-1) + piece) > limit) parts.push('');
    parts[parts.length - 1] += piece;
  }
  return parts.map((part, i) => [
    spec.instructions.replace(/\.md$/, `-${i + 1}.md`),
    `---\ntrigger: always_on\ndescription: "The user's rules for every task, part ${i + 1} of ${parts.length}"\n---\n\n${part}`,
  ]);
}

// What the agent settings in config.json write into this agent: keys by JSON
// file, config.toml keys and tables, and sections for its instructions.
function optionWrites(spec, config) {
  const out = { json: {}, toml: { keys: {}, tables: {} }, rules: [], files: {} };
  for (const [name, applies] of Object.entries(OPTIONS)) {
    if (!spec.options?.[name] || !applies(config)) continue;
    const write = spec.options[name](config);
    for (const [file, keys] of Object.entries(write.json ?? {})) out.json[file] = deepMerge(out.json[file] ?? {}, keys);
    Object.assign(out.toml.keys, write.toml?.keys);
    for (const [table, keys] of Object.entries(write.toml?.tables ?? {})) out.toml.tables[table] = { ...out.toml.tables[table], ...keys };
    if (write.rules) out.rules.push(write.rules);
    Object.assign(out.files, write.files);
  }
  return out;
}

function deepMerge(base, extra) {
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(extra)) {
    out[key] = isObject(value) && isObject(out[key]) ? deepMerge(out[key], value) : structuredClone(value);
  }
  return out;
}

function savedConsent(config) {
  const reviewers = config.disabledSkills.includes('external-review') ? [] : enabledReviewers(config);
  return reviewPolicy(reviewers, !config.disabledSkills.includes('oneshot') && config.oneshotRelease === 'production');
}

function enabledReviewers(config) {
  return Object.keys(PROVIDERS).filter((p) => config.reviewers[p].enabled);
}

function providersEnv(config, vendor) {
  const { reviewers } = config;
  const lines = [
    '# Written by bin/build.mjs from config.json.',
    `ENABLED="${enabledReviewers(config).join(' ')}"`,
    ...(vendor === 'codex' ? ['SKIP_CODEX_ARENA=1'] : []),
    `CURSOR_MODEL="${reviewers.cursor.model}"`,
    `GROK_MODEL="${reviewers.grok.model}"`,
    `GROK_EFFORT="${reviewers.grok.effort}"`,
    `CODEX_MODEL="${reviewers.codex.model}"`,
    `CODEX_EFFORT="${reviewers.codex.effort}"`,
    `CLAUDE_MODEL="${reviewers.claude.model}"`,
    `CLAUDE_EFFORT="${reviewers.claude.effort}"`,
    `ANTIGRAVITY_MODEL="${reviewers.antigravity.model}"`,
    `ANTIGRAVITY_EFFORT="${reviewers.antigravity.effort}"`,
    ...Object.keys(PROVIDERS).map((p) => `${p.toUpperCase()}_TIMEOUT="${reviewers[p].timeoutMinutes * 60}"`),
  ];
  return lines.join('\n') + '\n';
}

export function executorsTable(executors, assignments = [], effort) {
  const enabled = Object.keys(EXECUTORS).filter((name) => executors[name].enabled);
  const rows = enabled.flatMap((name) =>
    EXECUTOR_TIERS.filter((tier) => executors[name].tiers[tier])
      .map((tier) => `| ${name} | ${tier} | ${executors[name].tiers[tier].model} | ${executors[name].tiers[tier].effort ?? 'default'} |`));
  const lines = ['# Executors', '',
    'Keep recorded choices on resume. For new work, the current request wins, then a matching recommendation, then automatic selection. A different requested provider drops the recommendation’s model and effort.',
    'Only use enabled providers and combinations the host can launch. The light tier is read-only.',
    'Exclude exhausted choices only on a current host report for that provider or model. Missing or stale data is unknown. Model availability says nothing about quota. Leave account selection to the host.',
    'For automatic selection, use the requested tier. Rank current low-capacity warnings last, then prefer this session’s provider, then table order.',
    'A fixed model needs no tier row. Wait if automatic selection finds no row or a fixed choice cannot run. Never substitute for a fixed choice. Respect host restrictions on switching.', ''];
  if (effort) {
    const stages = Object.entries(EFFORT_STAGES).map(([stage, spec]) => `${spec.agent}: ${effort[stage]}`);
    const explicit = enabled.flatMap((name) => EXECUTOR_TIERS
      .filter((tier) => executors[name].overrides[tier].effort)
      .map((tier) => `${name} ${tier}`));
    lines.push(`For automatic Claude and Codex subagents, keep stage effort (${stages.join(', ')}) unless the tier has explicit effort. Explicit tier effort: ${explicit.join(', ') || 'none'}.`, '');
  }
  if (rows.length) lines.push('| Executor | Tier | Model | Effort |', '| --- | --- | --- | --- |', ...rows, '');
  else lines.push('No enabled executor has a model by tier.', '');
  for (const name of enabled.filter((name) => !executors[name].tiers.build)) {
    lines.push(`${name} has no build default. A matching preference can supply the model.`, '');
  }
  if (assignments.length) {
    lines.push('## Recommendations', '',
      'Apply model and effort independently. “by tier” inherits from this executor’s tier. “default” leaves effort unset.', '',
      '| Work | Executor | Model | Effort |', '| --- | --- | --- | --- |',
      ...assignments.map(({ work, executor, model, effort }) => {
        const name = executors[executor].enabled ? executor : `${executor} (off)`;
        const level = EXECUTORS[executor].efforts ? effort ?? 'by tier' : 'default';
        return `| ${work} | ${name} | ${model ?? 'by tier'} | ${level} |`;
      }), '');
  }
  return lines.join('\n');
}

// Splits a subagent file into its name, description, and body.
function parseAgent(text, rel) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) throw new BuildError(`agents/${rel} has no frontmatter`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  if (!meta.name || !meta.description) throw new BuildError(`agents/${rel} needs a name and a description`);
  return { meta, body: m[2].trim() + '\n' };
}

// Agents whose subagent frontmatter differs from Claude Code's get name and
// description only, plus the keys their format requires.
function plainAgent(text, rel, extra = {}) {
  const { meta, body } = parseAgent(text, rel);
  const lines = [`name: ${meta.name}`, `description: ${JSON.stringify(meta.description)}`];
  for (const [k, v] of Object.entries(extra)) lines.push(`${k}: ${v}`);
  return `---\n${lines.join('\n')}\n---\n\n${body}`;
}

function codexAgent(text, rel, check) {
  const { meta, body } = parseAgent(text, rel);
  const instructions = body.includes("'''")
    ? `"""\n${body.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"')}"""`
    : `'''\n${body}'''`;
  return [
    `name = ${JSON.stringify(meta.name)}`,
    `description = ${JSON.stringify(meta.description)}`,
    ...(check ? ['sandbox_mode = "read-only"', 'approval_policy = "never"'] : []),
    ...(meta.effort ? [`model_reasoning_effort = ${JSON.stringify(meta.effort)}`] : []),
    `developer_instructions = ${instructions}`,
    '',
  ].join('\n');
}

// Symlinks left by the old wiring. Only a link into a checkout of this
// repository is taken over; anything else is someone's data and stops the build.
function linksToMigrate(ctx, spec, dir) {
  const migrate = [];
  for (const rel of spec.links) {
    const path = join(dir, rel);
    if (!lexists(path) || !lstatSync(path).isSymbolicLink()) continue;
    let real;
    try {
      real = realpathSync(path);
    } catch {
      throw new TargetError(
        `${path} is a symlink to ${readlinkSync(path)}, which does not exist. ` +
          'Put that file back, or replace the link with a copy of it, and build again.',
      );
    }
    const holder = statSync(real).isDirectory() ? real : dirname(real);
    if (!rootCommits(holder).some((c) => ctx.roots.includes(c))) {
      throw new TargetError(
        `${path} is a symlink into ${real}, which is not a checkout of this repository. ` +
          'Move what it holds into local/, remove the link, and build again.',
      );
    }
    migrate.push(rel);
  }
  return migrate;
}

// A hook entry is the build's when its event, matcher, and commands match one the
// build wrote, so an entry the user retimed is still replaced, not doubled, and
// the user's own entry for another matcher is left alone.
// Claude and Codex nest commands under `hooks`; Cursor puts one on the entry.
function hookId(event, entry) {
  const commands = !isObject(entry) ? [] : Array.isArray(entry.hooks) ? entry.hooks.map((h) => h?.command) : [entry.command];
  return JSON.stringify([event, entry?.matcher ?? null, commands.sort()]);
}

// Keys the build owns entry by entry, so the user's own entries beside them stay.
const BY_ENTRY = new Set(['env', 'permissions']);
// Antigravity names each hook. This one is the build's whatever the user edited in it, and only
// their `enabled: false` stays.
const HOOK_NAME = 'oner';

function mergeEntries(own, value) {
  const out = { ...own };
  for (const [entry, v] of Object.entries(value)) {
    out[entry] = Array.isArray(v) && Array.isArray(out[entry])
      ? [...out[entry], ...v.filter((rule) => !out[entry].includes(rule))]
      : structuredClone(v);
  }
  return out;
}

function ownedEntries(before, value, old) {
  return Object.fromEntries(Object.entries(value).map(([entry, v]) => [entry,
    Array.isArray(v) && Array.isArray(before[entry])
      ? v.filter((rule) => !before[entry].includes(rule) || (Array.isArray(old?.[entry]) && old[entry].includes(rule)))
      : v]));
}

// Removes owned keys and hook entries recorded in oldOwned and the legacy hook
// commands, then adds the template's. Returns the new settings and what is owned.
export function mergeSettings(settings, template, oldOwned, legacyCommands) {
  const out = structuredClone(settings);
  if (out.hooks !== undefined && !isObject(out.hooks)) throw new TargetError('settings.json "hooks" is not an object');
  const ownedIds = new Set((oldOwned?.hooks ?? []).map((h) => hookId(h.event, h.entry)));
  const touched = new Set();

  for (const [event, list] of Object.entries(out.hooks ?? {})) {
    if (!Array.isArray(list)) throw new TargetError(`settings.json hooks.${event} is not a list`);
    const kept = [];
    for (const entry of list) {
      if (ownedIds.has(hookId(event, entry))) continue;
      const inner = isObject(entry) && Array.isArray(entry.hooks) ? entry.hooks : null;
      if (inner?.some((h) => legacyCommands.includes(h?.command))) {
        const rest = inner.filter((h) => !legacyCommands.includes(h?.command));
        if (rest.length) kept.push({ ...entry, hooks: rest });
        continue;
      }
      kept.push(entry);
    }
    if (kept.length !== list.length) touched.add(event);
    out.hooks[event] = kept;
  }
  for (const [key, value] of Object.entries(oldOwned?.keys ?? {})) {
    if (BY_ENTRY.has(key) && isObject(value) && isObject(out[key])) {
      for (const [entry, v] of Object.entries(value)) {
        const kept = template[key]?.[entry];
        if (Array.isArray(v) && Array.isArray(out[key][entry])) {
          out[key][entry] = out[key][entry].filter((rule) => !v.includes(rule) || (Array.isArray(kept) && kept.includes(rule)));
          if (!out[key][entry].length) delete out[key][entry];
        } else if (!(entry in (template[key] ?? {})) && canon(out[key][entry]) === canon(v)) delete out[key][entry];
      }
      if (!Object.keys(out[key]).length) delete out[key];
    } else if (!(key in template) && (key === HOOK_NAME || canon(out[key]) === canon(value))) delete out[key];
  }

  const owned = { keys: {}, hooks: [] };
  for (const [key, value] of Object.entries(template)) {
    if (key === 'hooks') continue;
    const before = out[key];
    const byEntry = BY_ENTRY.has(key) && isObject(before);
    out[key] = byEntry ? mergeEntries(before, value) : structuredClone(value);
    if (key === HOOK_NAME && before?.enabled === false) out[key].enabled = false;
    owned.keys[key] = byEntry ? ownedEntries(before, value, oldOwned?.keys?.[key]) : value;
  }
  for (const [event, entries] of Object.entries(template.hooks ?? {})) {
    out.hooks ??= {};
    out.hooks[event] ??= [];
    for (const entry of entries) {
      const id = hookId(event, entry);
      if (!out.hooks[event].some((e) => hookId(event, e) === id)) out.hooks[event].push(structuredClone(entry));
      owned.hooks.push({ event, entry });
    }
  }

  for (const event of touched) if (out.hooks[event].length === 0) delete out.hooks[event];
  if (touched.size && isObject(out.hooks) && Object.keys(out.hooks).length === 0) delete out.hooks;
  return { settings: out, owned };
}

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new TargetError(`${path} is not valid JSON. Delete it and build again.`);
  }
}

// Read through a symlink on purpose: migration keeps what the old file held.
function readSettings(path) {
  if (!existsSync(path)) return { exists: false, value: {} };
  const text = readFileSync(path, 'utf8');
  if (!text.trim()) return { exists: true, value: {} };
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    throw new TargetError(`${path} is not valid JSON (${err.message}). Fix it and build again.`);
  }
  if (!isObject(value)) throw new TargetError(`${path} does not hold a JSON object.`);
  return { exists: true, value };
}

function writeIfChanged(path, data, mode) {
  if (lexists(path)) {
    const st = lstatSync(path);
    if (st.isFile() && (st.mode & 0o777) === mode && readFileSync(path).equals(data)) return false;
  }
  mkdirSync(dirname(path), { recursive: true });
  // Unique per run: the hooks can start two builds at once.
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, data);
  chmodSync(tmp, mode);
  renameSync(tmp, path);
  return true;
}

function writeJson(path, value) {
  writeIfChanged(path, Buffer.from(JSON.stringify(value, null, 2) + '\n'), 0o644);
}

// Tolerates a parallel build removing the same file or directory first.
function removeOwned(dir, rel) {
  const path = join(dir, rel);
  try {
    unlinkSync(path);
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
  for (let d = dirname(path); d.startsWith(dir + sep); d = dirname(d)) {
    try {
      if (readdirSync(d).length) break;
      rmdirSync(d);
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      if (err.code === 'ENOTEMPTY') break;
      throw err;
    }
  }
  return true;
}

function rootCommits(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-list', '--max-parents=0', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

function lexists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Key-order-independent JSON, for comparing settings.
function canon(value) {
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}
