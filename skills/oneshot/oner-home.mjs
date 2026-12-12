import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runLocked } from './state-lock.mjs';

export const onerHome = () => join(homedir(), '.oner');

const script = fileURLToPath(import.meta.url);
const entry = (path) => lstatSync(path, { throwIfNoEntry: false, bigint: true });
const legacyRoot = () => join(homedir(), '.local', 'share', 'oner');
const identity = (stat) => stat && `${stat.dev}:${stat.ino}`;

function assertWorkspaceIgnored(home) {
  if (!entry(join(home, '.git'))) return;
  const tracked = execFileSync('git', ['-C', home, 'ls-files', '-z', '--', 'workspace']);
  if (tracked.length) throw new Error(`The Oner source checkout at ${home} already tracks files in workspace/. Set ONER_WORKSPACE to keep the data outside Git.`);
  try {
    execFileSync('git', ['-C', home, 'check-ignore', '-q', '--', 'workspace/'], { stdio: 'ignore' });
  } catch {
    throw new Error(`The Oner source checkout at ${home} must ignore workspace/. Update it before using the default workspace.`);
  }
}

function conflict(source, destination) {
  return new Error(`Workspace migration found conflicting paths at ${source} and ${destination}. Keep both and choose a workspace with ONER_WORKSPACE before continuing.`);
}

export function workspacePath() {
  if (process.env.ONER_WORKSPACE !== undefined) return resolve(process.env.ONER_WORKSPACE);
  if (process.env.XDG_DATA_HOME) return resolve(process.env.XDG_DATA_HOME, 'oner', 'workspace');

  const home = onerHome();
  const source = join(legacyRoot(), 'workspace');
  const destination = join(home, 'workspace');
  const journal = join(home, '.oner', 'workspace-migration');
  const from = entry(source);
  const to = entry(destination);
  if (from?.isSymbolicLink() && to?.isDirectory() && realpathSync(source) === realpathSync(destination)) return destination;
  if (!from && !entry(journal)) {
    if (to && !to.isDirectory()) throw conflict(source, destination);
    if (!to) assertWorkspaceIgnored(home);
    return destination;
  }

  mkdirSync(join(home, '.oner'), { recursive: true, mode: 0o700 });
  const result = runLocked([script], [`${journal}.lock`]);
  if (result.status !== 0) throw new Error(result.error?.message ?? (result.stderr.trim() || 'Could not migrate the Oner workspace.'));
  return destination;
}

function migrateWorkspace() {
  const home = onerHome();
  const source = join(legacyRoot(), 'workspace');
  const destination = join(home, 'workspace');
  const journal = join(home, '.oner', 'workspace-migration');
  const from = entry(source);
  const to = entry(destination);
  if (from?.isSymbolicLink() && to?.isDirectory() && realpathSync(source) === realpathSync(destination)) return;
  const expected = entry(journal) ? readFileSync(journal, 'utf8') : null;
  if (from?.isDirectory() && !to && (!expected || expected === identity(from))) {
    assertWorkspaceIgnored(home);
    // The inode identifies the moved directory if the process exits between rename and symlink.
    if (!expected) {
      const temp = `${journal}.tmp`;
      writeFileSync(temp, identity(from), { mode: 0o600 });
      renameSync(temp, journal);
    }
    chmodSync(source, 0o700);
    renameSync(source, destination);
  } else if (from || !to?.isDirectory() || expected !== identity(to)) {
    throw conflict(source, destination);
  }
  mkdirSync(legacyRoot(), { recursive: true, mode: 0o700 });
  symlinkSync(destination, source, 'dir');
}

if (process.argv[1] === script) {
  try {
    migrateWorkspace();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
