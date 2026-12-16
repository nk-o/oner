import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runLocked } from './state-lock.mjs';

export const onerHome = () => join(homedir(), '.oner');

export function scratchPath() {
  const home = onerHome();
  const dir = join(entry(join(home, '.git')) ? workspacePath() : home, 'tmp');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new Error(`Oner scratch must be a private directory: ${dir}`);
  }
  return realpathSync(dir);
}

const script = fileURLToPath(import.meta.url);
const entry = (path) => lstatSync(path, { throwIfNoEntry: false, bigint: true });
const legacyRoot = () => join(homedir(), '.local', 'share', 'oner');
const identity = (stat) => stat && `${stat.dev}:${stat.ino}`;
const isDirectory = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory();
let protectedCheckout;

function ignoreWorkspace(home) {
  if (!entry(join(home, '.git'))) return;
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  const git = (...args) => execFileSync('git', ['-C', home, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const tracked = git('ls-files', '-z', '--', 'workspace');
  if (tracked.length) throw new Error(`The Oner source checkout at ${home} already tracks files in workspace/. Set ONER_WORKSPACE to keep the data outside Git.`);
  const excluded = resolve(home, git('rev-parse', '--git-path', 'info/exclude').trimEnd());
  const current = entry(excluded) ? readFileSync(excluded, 'utf8') : '';
  if (!current.split(/\r?\n/).includes('/workspace')) {
    mkdirSync(dirname(excluded), { recursive: true });
    appendFileSync(excluded, `${current && !current.endsWith('\n') ? '\n' : ''}/workspace\n`);
  }
  try {
    git('check-ignore', '-q', '--', 'workspace');
  } catch {
    throw new Error(`The Oner source checkout at ${home} must ignore workspace/ before using the default workspace.`);
  }
}

function sharesDirectory(source, destination, from, to) {
  return (from?.isSymbolicLink() || to?.isSymbolicLink()) &&
    isDirectory(source) && isDirectory(destination) && realpathSync(source) === realpathSync(destination);
}

function forwardsTo(source, destination, from) {
  return from?.isSymbolicLink() && resolve(dirname(source), readlinkSync(source)) === destination;
}

function conflict(source, destination) {
  return new Error(`Workspace migration found conflicting paths at ${source} and ${destination}. Keep both and choose a workspace with ONER_WORKSPACE before continuing.`);
}

export function workspacePath({ readOnly = false } = {}) {
  if (process.env.ONER_WORKSPACE !== undefined) return resolve(process.env.ONER_WORKSPACE);
  if (process.env.XDG_DATA_HOME) return resolve(process.env.XDG_DATA_HOME, 'oner', 'workspace');

  const home = onerHome();
  const source = join(legacyRoot(), 'workspace');
  const destination = join(home, 'workspace');
  const journal = join(home, '.oner', 'workspace-migration');
  const from = entry(source);
  const to = entry(destination);
  if (readOnly) {
    if (from && !to && isDirectory(source)) return source;
    if (from && to && !sharesDirectory(source, destination, from, to)) throw conflict(source, destination);
    return destination;
  }
  const checkout = entry(join(home, '.git'));
  if (!entry(journal)) {
    if (!from || (!to && forwardsTo(source, destination, from)) || sharesDirectory(source, destination, from, to)) {
      if (to && !isDirectory(destination)) throw conflict(source, destination);
      if (!checkout || protectedCheckout === home) return destination;
    }
  }

  mkdirSync(join(home, '.oner'), { recursive: true, mode: 0o700 });
  const result = runLocked([script], [`${journal}.lock`]);
  if (result.status !== 0) throw new Error(result.error?.message ?? (result.stderr.trim() || 'Could not migrate the Oner workspace.'));
  if (checkout) protectedCheckout = home;
  return destination;
}

function migrateWorkspace() {
  const home = onerHome();
  const source = join(legacyRoot(), 'workspace');
  const destination = join(home, 'workspace');
  const journal = join(home, '.oner', 'workspace-migration');
  const from = entry(source);
  const to = entry(destination);
  const expected = entry(journal) ? readFileSync(journal, 'utf8') : null;
  if (sharesDirectory(source, destination, from, to)) {
    ignoreWorkspace(home);
    rmSync(journal, { force: true });
    return;
  }
  if ((!expected || !to) && (!from || (!to && forwardsTo(source, destination, from)))) {
    if (to && !isDirectory(destination)) throw conflict(source, destination);
    ignoreWorkspace(home);
    if (expected) rmSync(journal);
    return;
  }
  if (from?.isSymbolicLink() && !to && !expected && isDirectory(source)) {
    ignoreWorkspace(home);
    symlinkSync(realpathSync(source), destination, 'dir');
    return;
  }
  const move = from?.isDirectory() && !to && (!expected || expected === identity(from));
  if (!move && (from || !to?.isDirectory() || expected !== identity(to))) {
    throw conflict(source, destination);
  }
  ignoreWorkspace(home);
  if (move) {
    // The inode identifies the moved directory if the process exits between rename and symlink.
    if (!expected) {
      const temp = `${journal}.tmp`;
      writeFileSync(temp, identity(from), { mode: 0o600 });
      renameSync(temp, journal);
    }
    chmodSync(source, 0o700);
    renameSync(source, destination);
  }
  mkdirSync(legacyRoot(), { recursive: true, mode: 0o700 });
  symlinkSync(destination, source, 'dir');
  rmSync(journal, { force: true });
}

if (process.argv[1] === script) {
  try {
    migrateWorkspace();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
