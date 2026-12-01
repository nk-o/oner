import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const slotsFile = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'oner', 'worker-slots.json');

export function read(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export function commit(changes, locks) {
  const command = process.platform === 'darwin'
    ? ['lockf', '-k', '-t', '10']
    : ['flock', '-w', '10'];
  for (const lock of locks) mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  const [cmd, ...args] = [...locks.flatMap((lock) => [...command, lock]), process.execPath, fileURLToPath(import.meta.url)];
  const result = spawnSync(cmd, args, { input: JSON.stringify(changes), encoding: 'utf8' });
  if (result.status === 42) return false;
  if (result.status !== 0) throw new Error(result.error?.message ?? (result.stderr.trim() || `Could not lock ${locks.join(", ")}`));
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const changes = JSON.parse(readFileSync(0, 'utf8'));
  if (changes.some(({ file, raw }) => read(file) !== raw)) {
    process.exitCode = 42;
  } else {
    for (const { file, raw, next } of changes) {
      if (next === raw) continue;
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, next, { mode: 0o600 });
      renameSync(tmp, file);
    }
  }
}
