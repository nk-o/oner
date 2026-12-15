#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onerHome, scratchPath, workspacePath } from './oner-home.mjs';

export const digest = (data) => createHash('sha256').update(data).digest('hex');
export function entry(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if (error.code !== 'ENOTDIR') throw error;
  }
}
export const contains = (dir, path) => path === dir || path.startsWith(dir + sep);

export function git(root, args, { alternateIndex = false, inheritRepository = false } = {}) {
  const env = { ...process.env };
  if (!inheritRepository) {
    for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE']) delete env[key];
  }
  if (!alternateIndex) delete env.GIT_INDEX_FILE;
  return execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function project(cwd, { probe = false } = {}) {
  let checkouts = [];
  try {
    checkouts = git(cwd, ['worktree', 'list', '--porcelain', '-z']).split('\0')
      .filter((line) => line.startsWith('worktree ')).map((line) => realLocation(line.slice('worktree '.length)));
  } catch (error) {
    if (!/not a git repository/i.test(error.stderr ?? '')) {
      if (probe && (typeof error.status === 'number' || error.code === 'ENOENT')) return null;
      throw error;
    }
  }
  return { root: checkouts[0] ?? realpathSync(cwd), checkouts };
}

export function projectRoot(cwd = process.cwd()) {
  return project(cwd).root;
}

function realLocation(path) {
  if (entry(path)) return realpathSync(path);
  return join(realLocation(dirname(path)), basename(path));
}

export const projectsDir = () => join(realLocation(workspacePath()), 'projects');

function childRepos(root) {
  return readdirSync(root, { withFileTypes: true })
    .filter((child) => child.isDirectory() && entry(join(root, child.name, '.git')))
    .map((child) => child.name).sort();
}

function primaryGroup(root, projects) {
  if (!basename(root).startsWith('t3-')) return root;
  let worktrees;
  try {
    worktrees = realpathSync(join(homedir(), '.t3', 'worktrees'));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return root;
    throw error;
  }
  if (dirname(dirname(root)) !== worktrees) return root;
  const state = join(projects ?? projectsDir(), digest(root));
  const bookkeeping = /^(?:\.project(?:-[a-f0-9-]+\.tmp)?|\.(?:run-stop-target|requests-stop-state)-[a-f0-9]{12})$/;
  // A group with its own dispatcher state must survive the removal of legacy aliases.
  if (['.oner', '.specs'].some((name) => entry(join(root, name))?.isDirectory()) ||
      (entry(state)?.isDirectory() && readdirSync(state).some((name) => !bookkeeping.test(name)))) return root;

  const names = childRepos(root);
  let primary;
  for (const name of names) {
    const checkout = join(root, name);
    if (!entry(join(checkout, '.git'))?.isFile()) return root;
    const repo = project(checkout, { probe: true });
    if (!repo || repo.root === checkout || basename(repo.root) !== name || !repo.checkouts.includes(checkout)) return root;
    const parent = dirname(repo.root);
    if (primary && primary !== parent) return root;
    primary = parent;
  }
  if (!primary || !entry(primary)?.isDirectory() || project(primary, { probe: true })?.checkouts.length !== 0) return root;
  const original = childRepos(primary);
  return names.length === original.length && names.every((name, i) => name === original[i]) ? primary : root;
}

export function projectState(cwd, { create = false } = {}) {
  const { root: checkout, checkouts } = project(cwd ?? process.cwd());
  const projectDir = projectsDir();
  const stateDir = (root) => {
    const dir = join(projectDir, digest(root));
    const existing = entry(dir);
    if (existing && (!existing.isDirectory() || (existing.mode & 0o077))) throw new Error(`Oner project state must be a private directory: ${dir}`);
    return dir;
  };
  let dir = stateDir(checkout);
  const root = checkouts.length ? checkout : primaryGroup(checkout, projectDir);
  if (root !== checkout) dir = stateDir(root);
  const overlapsMirror = root !== checkout && (contains(dir, checkout) || contains(checkout, dir));
  const legacySource = root === realLocation(onerHome()) && contains(join(root, 'workspace'), dir);
  if (overlapsMirror || contains(dir, root) || checkouts.some((checkout) => contains(checkout, dir) && !(legacySource && checkout === root))) {
    throw new Error('Oner state must live outside the project. Choose a workspace outside the checkout.');
  }
  if (create) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const marker = join(dir, '.project');
    if (!entry(marker)) {
      const temp = join(dir, `.project-${randomUUID()}.tmp`);
      try {
        writeFileSync(temp, root, { flag: 'wx', mode: 0o600 });
        linkSync(temp, marker);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      } finally {
        rmSync(temp, { force: true });
      }
    }
  }
  return dir;
}

export function stateProject(path) {
  const base = projectsDir();
  const rel = relative(base, resolve(path));
  if (isAbsolute(rel) || rel.startsWith('..' + sep) || rel === '..') return null;
  const [id] = rel.split(sep);
  const marker = join(base, id, '.project');
  return /^[a-f0-9]{64}$/.test(id) && entry(marker)?.isFile() ? readFileSync(marker, 'utf8') : null;
}

export function migrationConflict(path) {
  const root = stateProject(path);
  return root ? join(projectState(root), '.migration-conflicts', digest(path) + '.json') : null;
}

export function checkMigrationConflict(path) {
  const marker = migrationConflict(path);
  if (!marker || !entry(dirname(marker))) return;
  const programOrRun = ['oneshot.md', 'program.json'].includes(basename(path));
  for (const name of readdirSync(dirname(marker))) {
    if (!name.endsWith('.json')) continue;
    const file = join(dirname(marker), name);
    if (!programOrRun && file !== marker) continue;
    try {
      const { original, live } = JSON.parse(readFileSync(file, 'utf8'));
      if (live === path || (programOrRun && contains(dirname(path), live))) {
        throw new Error(`The migration found conflicting versions of ${live}. Compare with ${original} and confirm the resolution with migrate.mjs --resolve <live-path>.`);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

const legacy = /^(.*)\/\.(?:oner|specs)(\/[^/]+)(\/.*)?$/;

export const migrationRecord = (source) => join(workspacePath(), 'migration', digest(source), 'current.json');

export function relocatedPath(path) {
  const match = legacy.exec(path);
  if (!match) return path;
  const [, checkout, name, suffix = ''] = match;
  const source = path.slice(0, checkout.length + (path.startsWith('/.oner/', checkout.length) ? 6 : 7));
  const canonical = entry(checkout) ? join(realpathSync(checkout), source.slice(checkout.length + 1)) : source;
  const key = name.slice(1);
  const get = (source) => {
    const file = migrationRecord(source);
    if (!entry(file)) return null;
    const paths = JSON.parse(readFileSync(file, 'utf8')).paths;
    return Object.hasOwn(paths, key) ? paths[key] : null;
  };
  // Older releases already moved these entries from .specs into .oner.
  const moved = (source) => get(source) ?? (basename(source) === '.specs' && !entry(join(source, key))
    ? get(join(dirname(source), '.oner')) : null);
  let target = moved(canonical);
  const group = dirname(canonical);
  const legacyDir = target ? null : entry(canonical);
  const danglingAlias = legacyDir?.isSymbolicLink() && !existsSync(canonical);
  if (!target && (!legacyDir || danglingAlias) && entry(group)?.isDirectory()) {
    const primary = primaryGroup(group);
    if (primary !== group && project(group, { probe: true })?.checkouts.length === 0) {
      const primarySource = join(primary, basename(canonical));
      if (!legacyDir || (resolve(group, readlinkSync(canonical)) === primarySource && !entry(primarySource))) {
        target = moved(primarySource);
      }
    }
  }
  return target ? target + suffix : path;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === '--root') console.log(projectRoot(process.argv[3]));
    else if (process.argv[2] === '--scratch') console.log(scratchPath());
    else if (process.argv[2] === '--checkout-id') console.log(digest(realpathSync(process.argv[3])));
    else console.log(projectState(process.argv[2], { create: process.argv[3] === '--create' }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
