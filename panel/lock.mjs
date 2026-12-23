// Writes several files only when each still holds what the caller read, under file locks shared
// with every other Oner process on this computer. A short shell script holds the locks for its
// whole life, so a crash cannot leave a lock behind. Starting Node for it took ten times as long.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Arguments come in threes: a file, a copy of what it should hold, and what replaces it. "-" stands
// for no file and "=" for no change. Nothing is replaced unless every file still matches.
const script = `
unchanged() {
  while [ $# -gt 0 ]; do
    if [ "$2" = - ]; then [ ! -e "$1" ] || exit 42
    else
      cmp -s "$1" "$2"
      case $? in 0) ;; 1) exit 42 ;; *) [ -e "$1" ] || exit 42; echo "Could not read $1" >&2; exit 1 ;; esac
    fi
    shift 3
  done
}
unchanged "$@"
while [ $# -gt 0 ]; do
  case "$3" in =) ;; -) rm -f "$1" || exit 1 ;; *) mv -f "$3" "$1" || exit 1 ;; esac
  shift 3
done`;

let writes = 0;

// False when another writer changed a file first.
export function commit(changes, locks) {
  const command = process.platform === 'darwin' ? ['lockf', '-k', '-t', '10'] : ['flock', '-w', '10'];
  for (const lock of locks) mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  const copies = [];
  const copy = (file, text) => {
    const path = `${file}.${process.pid}-${++writes}.tmp`;
    copies.push(path);
    writeFileSync(path, text, { mode: 0o600 });
    return path;
  };
  try {
    // Compared as bytes: a damaged character does not survive being read as text and written back.
    const held = changes.map(({ file, raw }) => raw === null ? null : readFileSync(file));
    if (held.some((bytes, at) => bytes && bytes.toString('utf8') !== changes[at].raw)) return false;
    const args = changes.flatMap(({ file, raw, next }, at) => {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      return [file, raw === null ? '-' : copy(file, held[at]), next === raw ? '=' : next === null ? '-' : copy(file, next)];
    });
    const [cmd, ...argv] = [...locks.flatMap(lock => [...command, lock]), 'sh', '-c', script, 'sh', ...args];
    const result = spawnSync(cmd, argv, { encoding: 'utf8' });
    if (result.status === 42) return false;
    if (result.status !== 0) throw new Error(result.error?.message ?? (result.stderr.trim() || `Could not lock ${locks.join(', ')}`));
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' && changes.some(({ file, raw }) => raw !== null && error.path === file)) return false;
    throw error;
  } finally {
    for (const path of copies) rmSync(path, { force: true });
  }
}
