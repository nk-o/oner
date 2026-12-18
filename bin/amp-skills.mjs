#!/usr/bin/env node
// Publishes the Amp skill set to Amp-hosted skills repositories: amp/skills to the workspace,
// local/amp/skills (the personal repository's) to the user's own. Amp loads that repository in every thread, orb, runner,
// and Puck, so a push here is how a change in Oner reaches Amp.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSkillFrontmatter } from '../build/skills.mjs';

const USAGE = `Usage: node bin/amp-skills.mjs check
       node bin/amp-skills.mjs publish --scope personal|workspace [--with-shared] [--push]
       node bin/amp-skills.mjs guidance --scope personal|workspace [--with-shared]

check    Refuses a skill Amp would skip or that reaches outside the checkout.
publish  Clones the hosted repository into .amp-skills/<scope>, replaces the skills Oner
         published there before, commits, and pushes with --push. Skills added in Amp
         settings are kept. The workspace gets amp/skills, personal gets local/amp/skills;
         --with-shared adds amp/skills to personal, to try a change before the workspace.
guidance Prints the Global AGENTS.md text for the scope: amp/AGENTS.md for the workspace,
         local/amp/AGENTS.md for personal (--with-shared adds amp/AGENTS.md). An agent sets it
         with manage_amp, settings update, key global_agent_guidance (personal) or
         workspace_global_agent_guidance.`;

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = [join(repo, 'amp', 'skills'), join(repo, 'local', 'amp', 'skills')];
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

function skillsIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).map((name) => ({ name, dir: join(dir, name) }));
}

function files(dir) {
  return readdirSync(dir, { recursive: true }).map(String).map((rel) => join(dir, rel)).filter((p) => lstatSync(p).isFile());
}

export function check() {
  const problems = [];
  const skills = SOURCES.flatMap(skillsIn);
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
      const data = readFileSync(file);
      bytes += data.length;
      const rel = relative(repo, file);
      if (data.length > LIMITS.fileBytes) problems.push(`${rel}: larger than 10 MiB`);
      if (data.includes(0)) problems.push(`${rel}: binary; hosted skill files must be text`);
      const lines = data.toString('utf8').split('\n');
      lines.forEach((line, i) => {
        for (const [pattern, why] of FORBIDDEN) if (pattern.test(line)) problems.push(`${rel}:${i + 1}: ${why}`);
      });
    }
    if (bytes > LIMITS.skillBytes) problems.push(`${name}: larger than 25 MiB`);
    repoBytes += bytes;
  }
  if (skills.length > LIMITS.skills) problems.push(`${skills.length} skills, Amp loads the first ${LIMITS.skills}`);
  if (repoBytes > LIMITS.repoBytes) problems.push(`the set is ${repoBytes} bytes, over the 25 MiB repository limit`);
  return { skills, bytes: repoBytes, problems };
}

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function publish(scope, push, withShared) {
  const { skills: all, problems } = check();
  if (problems.length) throw new Error(`check failed:\n${problems.join('\n')}`);
  const roots = scope === 'workspace' ? [SOURCES[0]] : withShared ? SOURCES : [SOURCES[1]];
  const skills = all.filter((s) => roots.includes(dirname(s.dir)));
  const short = { personal: 'user-skills', workspace: 'workspace-skills' }[scope];
  if (!short) throw new Error('--scope must be personal or workspace');
  const target = join(repo, '.amp-skills', scope);
  if (existsSync(join(target, '.git'))) {
    if (git(target, 'status', '--porcelain')) throw new Error(`${target} has uncommitted changes; commit or discard them first`);
    // A copy whose first push has not happened yet has no upstream to pull from.
    if (spawnSync('git', ['-C', target, 'rev-parse', '--verify', '-q', '@{upstream}']).status === 0) git(target, 'pull', '--ff-only', '--quiet');
  } else {
    mkdirSync(dirname(target), { recursive: true });
    const hosted = JSON.parse(execFileSync('amp', ['skills', 'repositories', '--json'], { encoding: 'utf8' }));
    const entry = hosted.find((r) => r.scope === { personal: 'user', workspace: 'workspace' }[scope]);
    if (entry && !entry.exists) {
      // Amp creates the repository on its first push and cannot clone it before that, so set
      // up the credential helper `amp clone` would have set up.
      execFileSync('amp', ['git-setup'], { stdio: 'inherit' });
      mkdirSync(target);
      git(target, 'init', '-q', '-b', 'main');
      git(target, 'remote', 'add', 'origin', entry.cloneURL);
    } else {
      execFileSync('amp', ['clone', short, target], { stdio: 'inherit' });
    }
  }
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
  if (tracked && !git(target, 'rev-list', '@{upstream}..HEAD')) return `${scope}: already current (${names.length} skills)`;
  if (!push) return `${scope}: committed in ${target}; run again with --push to publish`;
  git(target, 'push', '--quiet', '-u', 'origin', 'HEAD');
  return `${scope}: published ${names.length} skills; new threads load them, existing ones after Reload Configuration`;
}

export function guidance(scope, withShared) {
  if (scope !== 'personal' && scope !== 'workspace') throw new Error('--scope must be personal or workspace');
  const parts = [];
  if (scope === 'workspace' || withShared) parts.push(join(repo, 'amp', 'AGENTS.md'));
  if (scope === 'personal') parts.push(join(repo, 'local', 'amp', 'AGENTS.md'));
  const text = parts.filter(existsSync).map((p) => readFileSync(p, 'utf8').trim()).join('\n\n') + '\n';
  if (text.length > GUIDANCE_LIMIT) throw new Error(`guidance is ${text.length} characters; Amp keeps at most ${GUIDANCE_LIMIT}`);
  return text;
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === 'check') {
    const { skills, bytes, problems } = check();
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
    console.log(`${skills.length} skills, ${(bytes / 1024).toFixed(0)} KiB, within Amp's limits`);
  } else if (command === 'guidance') {
    process.stdout.write(guidance(rest[rest.indexOf('--scope') + 1], rest.includes('--with-shared')));
  } else if (command === 'publish') {
    const scope = rest[rest.indexOf('--scope') + 1];
    console.log(publish(rest.includes('--scope') ? scope : '', rest.includes('--push'), rest.includes('--with-shared')));
  } else {
    console.log(USAGE);
    process.exit(command ? 2 : 0);
  }
} catch (error) {
  console.error(`amp-skills: ${error.message}`);
  process.exit(1);
}
