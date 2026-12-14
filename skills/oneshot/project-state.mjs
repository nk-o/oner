#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

export function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function projectRoot(cwd = process.cwd()) {
  let primary;
  try {
    primary = git(cwd, 'worktree', 'list', '--porcelain', '-z').split('\0')[0].slice('worktree '.length);
  } catch (error) {
    if (!/not a git repository/i.test(error.stderr ?? '')) throw error;
  }
  return realpathSync(primary || cwd);
}

function realLocation(path) {
  if (entry(path)) return realpathSync(path);
  return join(realLocation(dirname(path)), basename(path));
}

export const projectsDir = () => join(realLocation(workspacePath()), 'projects');

export function projectState(cwd, { create = false } = {}) {
  const root = projectRoot(cwd);
  const dir = join(projectsDir(), digest(root));
  const existing = entry(dir);
  if (existing && (!existing.isDirectory() || (existing.mode & 0o077))) throw new Error(`Oner project state must be a private directory: ${dir}`);
  const legacySource = root === realLocation(onerHome()) && contains(join(root, 'workspace'), dir);
  if (!legacySource && (contains(root, dir) || contains(dir, root))) {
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
  const record = migrationRecord(canonical);
  if (!entry(record)) return path;
  const paths = JSON.parse(readFileSync(record, 'utf8')).paths;
  const target = Object.hasOwn(paths, name.slice(1)) ? paths[name.slice(1)] : null;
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
