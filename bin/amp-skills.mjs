#!/usr/bin/env node
// Publishes the Amp set to the workspace: amp/AGENTS.md followed by the overlay's AGENTS.md as
// the workspace Global AGENTS.md, and amp/skills with the overlay's skills/ to the Amp-hosted
// workspace skills repository. The overlay is a team's addendum, set as amp.overlay in config.
// Amp loads that repository in every thread, orb, runner, and Puck.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../build/config.mjs';
import { checkSkillFrontmatter } from '../build/skills.mjs';

const USAGE = `Usage: node bin/amp-skills.mjs check [--offline] [--guidance <file>]
       node bin/amp-skills.mjs publish [--push]
       node bin/amp-skills.mjs guidance

check    Refuses a skill Amp would skip or that reaches outside the checkout, and guidance over
         Amp's limit. Without --offline it also compares the hosted workspace skills with the
         sources and reports skills the personal repository shadows. --guidance compares a file
         holding the current workspace Global AGENTS.md with the composed text.
publish  Clones the hosted workspace repository into .amp-skills/workspace, replaces the skills
         Oner published there before, commits, and pushes with --push. Skills added in Amp
         settings are kept. Writes the composed guidance to .amp-skills/workspace-guidance.md.
guidance Prints the workspace Global AGENTS.md: amp/AGENTS.md, then the overlay's AGENTS.md.

The overlay is amp.overlay in Oner's config. Amp has no command that writes Global AGENTS.md:
an agent sets it with manage_amp, settings update, key workspace_global_agent_guidance.`;

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = '.oner-managed.json';
const GUIDANCE_LIMIT = 8000;
// Hosted repository limits from https://ampcode.com/docs/customize/skills.
const LIMITS = { skills: 200, filesPerSkill: 200, fileBytes: 10 * 2 ** 20, skillBytes: 25 * 2 ** 20, repoBytes: 25 * 2 ** 20 };
// What the Amp set must not reach: the old orchestration layer, private state outside the
// checkout, build tokens no build fills in, and other hosts' install paths.
const FORBIDDEN = [
  [/\{\{[a-z_]+\}\}/, 'a build token; Amp copies skills as they are'],
  [/oneshot\/|project-state\.mjs|oner-home\.mjs|series\.mjs|run\.mjs|state-lock/, 'the removed oneshot machinery'],
  [/~\/\.oner|\.oner\/workspace|guards\.md|board\.md/, 'private state outside the checkout'],
  [/\bmcporter\b/, "mcporter; use Amp's MCP tools"],
  [/executors\.md|oner\/session\//, 'executor and session files the Amp set does not install'],
  [/~\/\.claude\/|~\/\.config\/amp\/|\$HOME\/\.claude/, "another host's install path"],
];

const overlay = loadConfig(repo).ampOverlay;
const LAYERS = [join(repo, 'amp'), ...(overlay ? [overlay] : [])];

function skillsIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).map((name) => ({ name, dir: join(dir, name) }));
}

function files(dir) {
  return readdirSync(dir, { recursive: true }).map(String).filter((rel) => lstatSync(join(dir, rel)).isFile()).sort();
}

export function guidance() {
  const parts = LAYERS.map((l) => join(l, 'AGENTS.md')).filter(existsSync);
  return parts.map((p) => readFileSync(p, 'utf8').trim()).join('\n\n') + '\n';
}

export function check() {
  const problems = [];
  if (overlay && !existsSync(overlay)) problems.push(`amp.overlay ${overlay} does not exist; build to clone local/, or fix the path`);
  const skills = LAYERS.flatMap((l) => skillsIn(join(l, 'skills')));
  const seen = new Map();
  let repoBytes = 0;
  for (const { name, dir } of skills) {
    if (seen.has(name)) problems.push(`${name}: in both ${seen.get(name)} and ${dir}`);
    seen.set(name, dir);
    const list = files(dir);
    try {
      checkSkillFrontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8'), `${name}/SKILL.md`);
    } catch (error) {
      problems.push(error.message);
    }
    if (list.length > LIMITS.filesPerSkill) problems.push(`${name}: ${list.length} files, Amp loads at most ${LIMITS.filesPerSkill}`);
    let bytes = 0;
    for (const file of list) {
      const data = readFileSync(join(dir, file));
      bytes += data.length;
      const rel = relative(repo, join(dir, file));
      if (data.length > LIMITS.fileBytes) problems.push(`${rel}: larger than 10 MiB`);
      if (data.includes(0)) problems.push(`${rel}: binary; hosted skill files must be text`);
      data.toString('utf8').split('\n').forEach((line, i) => {
        for (const [pattern, why] of FORBIDDEN) if (pattern.test(line)) problems.push(`${rel}:${i + 1}: ${why}`);
      });
    }
    if (bytes > LIMITS.skillBytes) problems.push(`${name}: larger than 25 MiB`);
    repoBytes += bytes;
  }
  if (skills.length > LIMITS.skills) problems.push(`${skills.length} skills, Amp loads the first ${LIMITS.skills}`);
  if (repoBytes > LIMITS.repoBytes) problems.push(`the set is ${repoBytes} bytes, over the 25 MiB repository limit`);
  const text = guidance();
  if (text.length > GUIDANCE_LIMIT) problems.push(`guidance is ${text.length} characters; Amp keeps at most ${GUIDANCE_LIMIT}`);
  return { skills, bytes: repoBytes, guidanceLength: text.length, problems };
}

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function hostedRepositories() {
  const list = JSON.parse(execFileSync('amp', ['skills', 'repositories', '--json'], { encoding: 'utf8' }));
  return Object.fromEntries(list.map((r) => [r.scope, r]));
}

// A throwaway shallow copy of a hosted repository, or null when it has never been pushed.
function snapshot(entry) {
  if (!entry?.exists) return null;
  const dir = mkdtempSync(join(tmpdir(), 'amp-skills-'));
  execFileSync('git', ['clone', '-q', '--depth', '1', entry.cloneURL, dir], { stdio: ['ignore', 'ignore', 'inherit'] });
  return dir;
}

// Differences between what publish would push and what Amp serves now.
function drift(skills) {
  const hosted = hostedRepositories();
  const found = [];
  const workspace = snapshot(hosted.workspace);
  const user = snapshot(hosted.user);
  try {
    const published = workspace && existsSync(join(workspace, MANIFEST)) ? JSON.parse(readFileSync(join(workspace, MANIFEST), 'utf8')) : [];
    const names = new Set(skills.map((s) => s.name));
    for (const { name, dir } of skills) {
      const there = workspace && join(workspace, name);
      if (!there || !existsSync(there)) {
        found.push(`workspace skills: ${name} is not published`);
        continue;
      }
      const ours = files(dir);
      const theirs = files(there);
      const changed = [...new Set([...ours, ...theirs])].filter((f) => !ours.includes(f) || !theirs.includes(f)
        || !readFileSync(join(dir, f)).equals(readFileSync(join(there, f))));
      if (changed.length) found.push(`workspace skills: ${name} differs in ${changed.join(', ')}`);
    }
    for (const name of published) if (!names.has(name)) found.push(`workspace skills: ${name} is published but no longer in the sources`);
    for (const { name } of user ? skillsIn(user) : []) {
      if (names.has(name)) found.push(`personal skills: ${name} has the name of a workspace skill and hides one of them`);
    }
    if (user && existsSync(join(user, MANIFEST))) found.push(`personal skills: ${MANIFEST} is there, but Oner no longer publishes personal skills`);
  } finally {
    for (const dir of [workspace, user]) if (dir) rmSync(dir, { recursive: true, force: true });
  }
  return found;
}

function publish(push) {
  const { skills, problems } = check();
  if (problems.length) throw new Error(`check failed:\n${problems.join('\n')}`);
  const target = join(repo, '.amp-skills', 'workspace');
  if (existsSync(join(target, '.git'))) {
    if (git(target, 'status', '--porcelain')) throw new Error(`${target} has uncommitted changes; commit or discard them first`);
    // A copy whose first push has not happened yet has no upstream to pull from.
    if (spawnSync('git', ['-C', target, 'rev-parse', '--verify', '-q', '@{upstream}']).status === 0) git(target, 'pull', '--ff-only', '--quiet');
  } else {
    mkdirSync(dirname(target), { recursive: true });
    const entry = hostedRepositories().workspace;
    if (entry && !entry.exists) {
      // Amp creates the repository on its first push and cannot clone it before that, so set
      // up the credential helper `amp clone` would have set up.
      execFileSync('amp', ['git-setup'], { stdio: 'inherit' });
      mkdirSync(target);
      git(target, 'init', '-q', '-b', 'main');
      git(target, 'remote', 'add', 'origin', entry.cloneURL);
    } else {
      execFileSync('amp', ['clone', 'workspace-skills', target], { stdio: 'inherit' });
    }
  }
  const text = guidance();
  const guidanceFile = join(repo, '.amp-skills', 'workspace-guidance.md');
  writeFileSync(guidanceFile, text);
  const guidanceNote = `The workspace Global AGENTS.md (${text.length} characters) is in ${relative(repo, guidanceFile)}. `
    + 'Amp has no command that writes it: ask an Amp thread to set workspace_global_agent_guidance from that file with manage_amp, '
    + 'or paste it in Workspace Settings > Instructions.';
  const manifestPath = join(target, MANIFEST);
  const before = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : [];
  const names = skills.map((s) => s.name).sort();
  const foreign = names.filter((n) => existsSync(join(target, n)) && !before.includes(n));
  if (foreign.length) throw new Error(`the hosted repository already has skills Oner did not publish: ${foreign.join(', ')}. Rename or remove them first.`);
  for (const name of before) rmSync(join(target, name), { recursive: true, force: true });
  for (const { name, dir } of skills) cpSync(dir, join(target, name), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(names, null, 2) + '\n');
  git(target, 'add', '-A');
  if (git(target, 'status', '--porcelain')) {
    const head = git(repo, 'rev-parse', '--short', 'HEAD');
    git(target, 'commit', '-q', '-m', `chore: sync ${names.length} skills from oner ${head}`);
  }
  const tracked = spawnSync('git', ['-C', target, 'rev-parse', '--verify', '-q', '@{upstream}']).status === 0;
  if (tracked && !git(target, 'rev-list', '@{upstream}..HEAD')) return `Workspace skills already current (${names.length} skills).\n${guidanceNote}`;
  if (!push) return `Committed in ${target}; run again with --push to publish.\n${guidanceNote}`;
  git(target, 'push', '--quiet', '-u', 'origin', 'HEAD');
  return `Published ${names.length} workspace skills; new threads load them, open ones after Reload Configuration.\n${guidanceNote}`;
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === 'check') {
    const { skills, bytes, guidanceLength, problems } = check();
    if (!problems.length && !rest.includes('--offline')) problems.push(...drift(skills));
    const at = rest.indexOf('--guidance');
    if (at !== -1) {
      const current = readFileSync(rest[at + 1], 'utf8').trim();
      if (current !== guidance().trim()) problems.push('workspace guidance: the Amp setting differs from amp/AGENTS.md plus the overlay; publish it again');
    }
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
    const scope = rest.includes('--offline') ? 'within Amp\'s limits' : at === -1 ? 'match Amp; guidance not compared (pass --guidance)' : 'match Amp';
    console.log(`${skills.length} skills, ${(bytes / 1024).toFixed(0)} KiB, guidance ${guidanceLength} characters, ${scope}`);
  } else if (command === 'guidance') {
    process.stdout.write(guidance());
  } else if (command === 'publish') {
    console.log(publish(rest.includes('--push')));
  } else {
    console.log(USAGE);
    process.exit(command ? 2 : 0);
  }
} catch (error) {
  console.error(`amp-skills: ${error.message}`);
  process.exit(1);
}
