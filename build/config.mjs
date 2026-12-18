import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { onerHome, scratchPath } from '../skills/oneshot/oner-home.mjs';
import { digest } from '../skills/oneshot/project-state.mjs';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { BOT_MODES, EFFORT_LEVELS, EFFORT_STAGES, EXECUTOR_TIERS, EXECUTORS, PROVIDERS, REVIEW_BOTS, TARGETS } from './targets.mjs';

export class BuildError extends Error {}
// A refusal caused by what is in one agent's directory, not by the sources.
export class TargetError extends BuildError {}

// A relative path is taken from the checkout, not from whatever directory a
// hook happens to run in.
export function expandHome(path, base) {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return resolve(base, path);
}

// Codex and Cursor both read ~/.agents/skills on their own, so a checkout there
// would put the unrendered sources in front of them beside the built copies.
export function assertCheckoutLocation(repoDir) {
  const reserved = join(homedir(), '.agents');
  if (existsSync(reserved) && realpathSync(repoDir) === realpathSync(reserved)) {
    throw new BuildError(
      `this checkout is ${reserved}, which Codex and Cursor read as a skills folder. ` +
        'Clone the repository somewhere else and build from there.',
    );
  }
}

function readConfigText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function parseConfig(text, file) {
  if (text === null) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new BuildError(`${file} is not valid JSON.`);
  }
}

export function configSchema(repoDir, file) {
  const path = relative(dirname(file), join(repoDir, 'config.schema.json'));
  return path.startsWith('.') ? path : `./${path}`;
}

function linkedWorktree(repoDir) {
  if (!lstatSync(join(repoDir, '.git'), { throwIfNoEntry: false })?.isFile()) return false;
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE']) delete env[key];
  const [gitDir, commonDir] = execFileSync('git',
    ['-C', repoDir, 'rev-parse', '--git-dir', '--git-common-dir'],
    { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd().split('\n');
  return resolve(repoDir, gitDir) !== resolve(repoDir, commonDir);
}

export function readConfig(repoDir) {
  const legacy = join(repoDir, 'config.json');
  // A linked worktree's settings are specific to its build.
  const override = process.env.ONER_CONFIG || (linkedWorktree(repoDir) ? legacy : null);
  const file = override ? expandHome(override, repoDir) : join(onerHome(), 'config.json');
  let text = readConfigText(file);
  if (text === null && !override && file !== legacy) {
    const previous = readConfigText(legacy);
    if (previous !== null) {
      const raw = parseConfig(previous, legacy);
      validateConfig(raw, repoDir);
      if (raw.$schema === './config.schema.json') raw.$schema = configSchema(repoDir, file);
      for (const target of Object.values(raw.targets ?? {})) {
        if (typeof target.dir === 'string' && !isAbsolute(target.dir) && target.dir !== '~' && !target.dir.startsWith('~/')) {
          target.dir = expandHome(target.dir, repoDir);
        }
      }
      const tempDir = scratchPath();
      const temp = join(tempDir, `config-${randomUUID()}.tmp`);
      try {
        writeFileSync(temp, `${JSON.stringify(raw, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
        linkSync(temp, file);
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      } finally {
        rmSync(temp, { force: true });
      }
      text = readConfigText(file);
    }
  }
  return { file, text, raw: parseConfig(text, file) };
}

export function saveConfig(file, before, after) {
  const target = lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ? realpathSync(file) : file;
  const lock = join(onerHome(), 'config-locks', digest(target) + '.lock');
  return commit([{ file: target, raw: before, next: after }], [lock]);
}

// An agent that was never installed has no home directory, or one that holds only what
// another agent or the build put there.
export function agentDirExists(spec, dir) {
  if (!spec.notOwn) return existsSync(dir);
  try {
    if (readdirSync(dir).some((name) => !spec.notOwn.test(name))) return true;
    // The build writes only hooks into this file, so any other key came from the agent or the user.
    return Object.keys(JSON.parse(readFileSync(join(dir, spec.settings.file), 'utf8'))).some((key) => key !== 'hooks');
  } catch {
    return false;
  }
}

const ONESHOT_RELEASES = ['pr', 'production'];
const RETIRED_SKILLS = new Set(['architecture-scan', 'gardener', 'oneshot-auto', 'break-api', 'break-ui', 'pr-feedback']);
const RENAMED = { improve: 'improve-code' };

// Returns the config with every default filled in and every dir absolute:
// { language, disabledSkills, effort: { <stage>: <level> }, reviewers: { <provider>: { enabled, ... } },
//   reviewBots: { <bot>: <mode> }, browser, attribution, telemetry, guard, autoCompact: <tokens> | null, parallel,
//   oneshotRelease: 'pr' | 'production', executors: { <provider>: { enabled, tiers: { <tier>: { model, effort? } } } }, assignments: [{ work, executor, model?, effort? }],
//   targets: { <name>: { enabled, dir } } }
export function loadConfig(repoDir) {
  return validateConfig(readConfig(repoDir).raw, repoDir);
}

// The same checks for a config that is not on disk yet, such as one the settings
// page is about to save.
export function validateConfig(raw, repoDir) {
  const at = (path, msg) => new BuildError(`config.json ${path}: ${msg}`);
  if (!isObject(raw)) throw at('', 'must be an object');
  onlyKeys(raw, ['$schema', 'language', 'local', 'amp', 'skills', 'effort', 'externalReview', 'reviewBots', 'browser', 'attribution', 'telemetry', 'guard', 'autoCompact', 'oneshot', 'orchestration', 'executors', 'targets'], '', at);

  if (raw.language !== undefined && (typeof raw.language !== 'string' || !raw.language.trim())) {
    throw at('language', 'must be a language name, such as "English"');
  }

  const local = objectAt(raw.local, 'local', at);
  onlyKeys(local, ['repository'], 'local', at);
  let localRepository = null;
  if (local.repository !== undefined && local.repository !== null && local.repository !== '') {
    const value = local.repository;
    if (typeof value !== 'string' || /[\0\r\n]/.test(value) || !value) {
      throw at('local.repository', 'must be a Git repository URL or an absolute path');
    }
    if (/^(?:\/|~\/)/.test(value)) localRepository = expandHome(value, repoDir);
    else if (/\s/.test(value)) throw at('local.repository', 'encode spaces in Git URLs');
    else if (/^[\w.-]+@[\w.-]+:[^\s]+$/.test(value)) localRepository = value;
    else {
      let url;
      try { url = new URL(value); } catch {}
      if (!url || !['https:', 'ssh:', 'file:'].includes(url.protocol) || url.password
        || url.protocol === 'https:' && url.username || url.search || url.hash) {
        throw at('local.repository', 'use an HTTPS, SSH or file URL without embedded credentials');
      }
      localRepository = value;
    }
  }

  const amp = objectAt(raw.amp, 'amp', at);
  onlyKeys(amp, ['overlay'], 'amp', at);
  if (amp.overlay !== undefined && amp.overlay !== null && (typeof amp.overlay !== 'string' || !amp.overlay.trim())) {
    throw at('amp.overlay', 'must be a directory path');
  }
  const ampOverlay = amp.overlay ? expandHome(amp.overlay, repoDir) : null;

  const skills = objectAt(raw.skills, 'skills', at);
  onlyKeys(skills, ['disabled'], 'skills', at);
  const listed = skills.disabled ?? [];
  if (!Array.isArray(listed) || listed.some((s) => typeof s !== 'string')) {
    throw at('skills.disabled', 'must be a list of skill names');
  }
  const disabled = listed.filter((name) => !RETIRED_SKILLS.has(name)).map((name) => RENAMED[name] ?? name);
  const known = new Set(listSkills(repoDir));
  for (const name of disabled) {
    if (!known.has(name)) throw at('skills.disabled', `no skill named "${name}" in skills/`);
  }

  const effortIn = objectAt(raw.effort, 'effort', at);
  onlyKeys(effortIn, Object.keys(EFFORT_STAGES), 'effort', at);
  const effort = {};
  for (const [stage, spec] of Object.entries(EFFORT_STAGES)) {
    const level = effortIn[stage] ?? spec.default;
    if (!EFFORT_LEVELS.includes(level)) throw at(`effort.${stage}`, `must be one of: ${EFFORT_LEVELS.join(', ')}`);
    effort[stage] = level;
  }

  const reviewIn = objectAt(raw.externalReview, 'externalReview', at);
  onlyKeys(reviewIn, Object.keys(PROVIDERS), 'externalReview', at);
  const reviewers = {};
  for (const [name, spec] of Object.entries(PROVIDERS)) {
    const path = `externalReview.${name}`;
    const r = objectAt(reviewIn[name], path, at);
    onlyKeys(r, ['enabled', 'timeoutMinutes', ...Object.keys(spec.defaults)], path, at);
    boolAt(r.enabled, `${path}.enabled`, at);
    const out = { enabled: r.enabled ?? spec.defaultEnabled ?? true };
    for (const [key, value] of Object.entries(spec.defaults)) {
      if (r[key] !== undefined && (typeof r[key] !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(r[key]))) {
        throw at(`${path}.${key}`, 'must be a plain name such as "gpt-5.6-sol"');
      }
      out[key] = r[key] ?? value;
    }
    if (spec.effortInModelName && !spec.efforts.includes(out.effort)) throw at(`${path}.effort`, `must be one of: ${spec.efforts.join(', ')}`);
    if (r.timeoutMinutes !== undefined && !(Number.isInteger(r.timeoutMinutes) && r.timeoutMinutes >= 1 && r.timeoutMinutes <= 1440)) {
      throw at(`${path}.timeoutMinutes`, 'must be a whole number of minutes from 1 to 1440');
    }
    out.timeoutMinutes = r.timeoutMinutes ?? spec.defaultTimeoutMinutes ?? 15;
    reviewers[name] = out;
  }

  const botsIn = objectAt(raw.reviewBots, 'reviewBots', at);
  onlyKeys(botsIn, Object.keys(REVIEW_BOTS), 'reviewBots', at);
  const reviewBots = {};
  for (const [name, spec] of Object.entries(REVIEW_BOTS)) {
    const mode = botsIn[name] ?? spec.default;
    if (!BOT_MODES.includes(mode)) throw at(`reviewBots.${name}`, `must be one of: ${BOT_MODES.join(', ')}`);
    reviewBots[name] = mode;
  }

  const switches = {};
  for (const [key, fallback] of [['browser', false], ['attribution', false], ['telemetry', true], ['guard', true]]) {
    const value = objectAt(raw[key], key, at);
    onlyKeys(value, ['enabled'], key, at);
    boolAt(value.enabled, `${key}.enabled`, at);
    switches[key] = value.enabled ?? fallback;
  }
  const compact = objectAt(raw.autoCompact, 'autoCompact', at);
  onlyKeys(compact, ['tokens'], 'autoCompact', at);
  if (compact.tokens !== undefined && !(Number.isInteger(compact.tokens) && compact.tokens >= 100000 && compact.tokens <= 1000000)) {
    throw at('autoCompact.tokens', 'must be a whole number of tokens from 100000 to 1000000');
  }

  const oneshot = objectAt(raw.oneshot, 'oneshot', at);
  onlyKeys(oneshot, ['release'], 'oneshot', at);
  if (oneshot.release !== undefined && !ONESHOT_RELEASES.includes(oneshot.release)) {
    throw at('oneshot.release', `must be one of: ${ONESHOT_RELEASES.join(', ')}`);
  }

  const orchestration = objectAt(raw.orchestration, 'orchestration', at);
  onlyKeys(orchestration, ['parallel'], 'orchestration', at);
  if (orchestration.parallel !== undefined && orchestration.parallel !== 'auto' && !(Number.isInteger(orchestration.parallel) && orchestration.parallel >= 1)) {
    throw at('orchestration.parallel', 'must be a whole number of stages, 1 or more, or auto');
  }

  function checkModel(choice, spec, path) {
    if (choice.model !== undefined && (typeof choice.model !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(choice.model))) {
      throw at(`${path}.model`, 'must be a plain name such as "sonnet"');
    }
    if (choice.effort !== undefined && !spec.efforts?.includes(choice.effort)) {
      if (!spec.efforts) throw at(`${path}.effort`, 'is unsupported for this executor');
      throw at(`${path}.effort`, `must be one of: ${spec.efforts.join(', ')}`);
    }
  }

  const executorsIn = objectAt(raw.executors, 'executors', at);
  onlyKeys(executorsIn, [...Object.keys(EXECUTORS), 'assign'], 'executors', at);
  const executors = {};
  for (const [name, spec] of Object.entries(EXECUTORS)) {
    const path = `executors.${name}`;
    const e = objectAt(executorsIn[name], path, at);
    onlyKeys(e, ['enabled', ...EXECUTOR_TIERS], path, at);
    boolAt(e.enabled, `${path}.enabled`, at);
    const tiers = {};
    const overrides = {};
    for (const tier of EXECUTOR_TIERS) {
      const t = objectAt(e[tier], `${path}.${tier}`, at);
      onlyKeys(t, spec.efforts ? ['model', 'effort'] : ['model'], `${path}.${tier}`, at);
      checkModel(t, spec, `${path}.${tier}`);
      overrides[tier] = t;
      const merged = { ...spec.tiers[tier], ...t };
      if (merged.model) tiers[tier] = merged;
    }
    executors[name] = { enabled: e.enabled ?? spec.defaultEnabled, tiers, overrides };
  }
  const assignIn = executorsIn.assign ?? [];
  if (!Array.isArray(assignIn)) throw at('executors.assign', 'must be a list of { "work": "...", "executor": "..." }');
  const assignments = assignIn.map((item, i) => {
    const path = `executors.assign.${i}`;
    const a = objectAt(item, path, at);
    onlyKeys(a, ['work', 'executor', 'model', 'effort'], path, at);
    const work = typeof a.work === 'string' ? a.work.trim() : '';
    if (!work) throw at(`${path}.work`, 'is empty, name the kind of work');
    if (/[|\r\n]/.test(work)) throw at(`${path}.work`, 'must be one line naming the kind of work, without "|"');
    if (assignIn.slice(0, i).some((b) => typeof b?.work === 'string' && b.work.trim() === work)) throw at(`${path}.work`, `repeats an earlier entry, "${work}"`);
    if (typeof a.executor !== 'string' || !Object.hasOwn(EXECUTORS, a.executor)) throw at(`${path}.executor`, `must be one of: ${Object.keys(EXECUTORS).join(', ')}`);
    checkModel(a, EXECUTORS[a.executor], path);
    return { ...a, work };
  });

  const targetsIn = objectAt(raw.targets, 'targets', at);
  onlyKeys(targetsIn, Object.keys(TARGETS), 'targets', at);
  const targets = {};
  for (const [name, spec] of Object.entries(TARGETS)) {
    const path = `targets.${name}`;
    const t = objectAt(targetsIn[name], path, at);
    onlyKeys(t, ['enabled', 'dir'], path, at);
    boolAt(t.enabled, `${path}.enabled`, at);
    if (t.dir !== undefined && (typeof t.dir !== 'string' || t.dir === '')) {
      throw at(`${path}.dir`, 'must be a non-empty path');
    }
    const dir = expandHome(t.dir ?? spec.defaultDir, repoDir);
    targets[name] = { enabled: t.enabled ?? (spec.alwaysOn || agentDirExists(spec, dir)), explicit: t.enabled !== undefined, dir };
  }

  return { language: raw.language?.trim() ?? 'English', localRepository, ampOverlay, disabledSkills: disabled, effort, reviewers, reviewBots, ...switches, autoCompact: compact.tokens ?? null, oneshotRelease: oneshot.release ?? 'pr', parallel: orchestration.parallel ?? 'auto', executors, assignments, targets };
}

export function listSkills(repoDir) {
  const dir = join(repoDir, 'skills');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => existsSync(join(dir, n, 'SKILL.md')))
    .sort();
}

function objectAt(value, path, at) {
  if (value === undefined) return {};
  if (!isObject(value)) throw at(path, 'must be an object');
  return value;
}

function boolAt(value, path, at) {
  if (value !== undefined && typeof value !== 'boolean') throw at(path, 'must be true or false');
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function onlyKeys(obj, allowed, path, at) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw at(path ? `${path}.${key}` : key, `unknown key, expected one of: ${allowed.join(', ')}`);
    }
  }
}
