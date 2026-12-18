// Writes several files only when each still holds what the caller read, under file locks shared
// with every other Oner process on this computer. The write runs in a child process that holds
// the locks for its whole life, so a crash cannot leave a lock behind.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

function read(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function runLocked(args, locks, input) {
  const command = process.platform === 'darwin' ? ['lockf', '-k', '-t', '10'] : ['flock', '-w', '10'];
  for (const lock of locks) mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  const [cmd, ...argv] = [...locks.flatMap((lock) => [...command, lock]), process.execPath, ...args];
  // In the desktop app process.execPath is Electron, which runs a script only as Node.
  return spawnSync(cmd, argv, { input, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
}

// False when another writer changed a file first.
export function commit(changes, locks) {
  const result = runLocked([fileURLToPath(import.meta.url)], locks, JSON.stringify(changes));
  if (result.status === 42) return false;
  if (result.status !== 0) throw new Error(result.error?.message ?? (result.stderr.trim() || `Could not lock ${locks.join(', ')}`));
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const changes = JSON.parse(readFileSync(0, 'utf8'));
  if (changes.some(({ file, raw }) => read(file) !== raw)) {
    process.exitCode = 42;
  } else {
    for (const { file, raw, next } of changes) {
      if (next === raw) continue;
      if (next === null) {
        rmSync(file, { force: true });
        continue;
      }
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, next, { mode: 0o600 });
      renameSync(tmp, file);
    }
  }
}
