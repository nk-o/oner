import { spawnSync } from 'node:child_process';
import { copyFileSync, constants, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// claude plugin eval gives each run its own HOME and denies the user's real cache.
const confined = Boolean(process.env.CLAUDE_CODE_EVAL_CONFINED);
const slotsDir = join(homedir(), '.oner', 'series-workers');
export const slotsFile = join(slotsDir, 'worker-slots.json');

export function readSlots() {
  mkdirSync(slotsDir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(slotsDir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o022)) {
    throw new Error(`The worker registry directory must be owned by this user and writable only by its owner: ${slotsDir}`);
  }
  if (!lstatSync(slotsFile, { throwIfNoEntry: false })) {
    const legacy = join(homedir(), '.cache', 'oner-series-workers', 'worker-slots.json');
    try {
      copyFileSync(legacy, slotsFile, constants.COPYFILE_EXCL);
    } catch (error) {
      if (!['ENOENT', 'EEXIST'].includes(error.code)) throw error;
    }
  }
  return read(slotsFile);
}

function read(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export function runLocked(args, locks, input, env = process.env) {
  const command = process.platform === 'darwin'
    ? ['lockf', '-k', '-t', '10']
    : ['flock', '-w', '10'];
  for (const lock of locks) mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  // claude plugin eval refuses to start lockf and flock, and a confined run's registry has no other writer.
  const held = confined ? [] : locks.flatMap((lock) => [...command, lock]);
  const [cmd, ...argv] = [...held, process.execPath, ...args];
  return spawnSync(cmd, argv, { input, env, encoding: 'utf8' });
}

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
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, next, { mode: 0o600 });
      renameSync(tmp, file);
    }
  }
}
