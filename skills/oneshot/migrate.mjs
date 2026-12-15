#!/usr/bin/env node
import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, cpSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, readSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onerHome, workspacePath } from './oner-home.mjs';
import { contains, digest, entry, git, migrationConflict, migrationRecord, projectRoot, projectState } from './project-state.mjs';
import { taskId, repoKey, save } from './workspace.mjs';
import { runLocked } from './state-lock.mjs';

export const OLD = '.specs';
export const NEW = '.oner';

const script = fileURLToPath(import.meta.url);
const migration = () => join(workspacePath(), 'migration');
const read = (file) => entry(file)?.isFile() ? readFileSync(file, 'utf8') : null;
const json = (file) => JSON.parse(read(file) ?? 'null');

function put(file, content, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = join(dirname(file), `.migration-${randomUUID()}`);
  try {
    writeFileSync(temp, content, { flag: 'wx', mode });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function fileHash(path) {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.allocUnsafe(256 * 1024);
    let bytes;
    while ((bytes = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, bytes));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

const fileIdentity = (stat, hash) => `file:${Number(Boolean(stat.mode & 0o100))}:${hash}`;

function fingerprint(path) {
  const stat = entry(path);
  if (!stat) return null;
  if (stat.isSymbolicLink()) return `link:${readlinkSync(path)}`;
  if (stat.isFile()) return fileIdentity(stat, fileHash(path));
  if (!stat.isDirectory()) throw new Error(`Unsupported entry at ${path}; its directory stays in place.`);
  return `dir:${digest(JSON.stringify(readdirSync(path).sort().map((name) => [name, fingerprint(join(path, name))])))}`;
}

function repoInfo(dir) {
  try {
    const top = git(dir, ['rev-parse', '--show-toplevel']).trimEnd();
    return top === dir ? { primary: projectRoot(dir), worktrees: git(dir, ['worktree', 'list', '--porcelain', '-z'])
      .split('\0').filter((value) => value.startsWith('worktree ')).map((value) => value.slice(9)) } : null;
  } catch (error) {
    if (!/not a git repository/i.test(error.stderr ?? '')) throw error;
    return null;
  }
}

function discover(roots, recursive) {
  const found = new Map();
  function visit(input) {
    if (!entry(input)?.isDirectory()) return;
    const root = realpathSync(input);
    if (found.has(root) || contains(workspacePath(), root)) return;
    const repo = entry(join(root, '.git')) ? repoInfo(root) : null;
    found.set(root, repo);
    for (const tree of repo?.worktrees ?? []) {
      if (tree !== root) visit(tree);
    }
    if (!recursive) return;
    for (const child of readdirSync(root, { withFileTypes: true })) {
      if (!child.isDirectory() || child.name.startsWith('.') || ['node_modules', 'vendor'].includes(child.name)) continue;
      visit(join(root, child.name));
    }
  }
  roots.forEach(visit);
  return found;
}

function gitTracks(root, path) {
  const list = ['ls-files', '-z', '--', path];
  if (git(root, list) || (process.env.GIT_INDEX_FILE && git(root, list, { alternateIndex: true }))) return true;
  try {
    return Boolean(git(root, ['ls-tree', '-z', 'HEAD', '--', path]));
  } catch (error) {
    if (!/Not a valid object name HEAD/.test(error.stderr ?? '')) throw error;
    return false;
  }
}

function ignored(root, name, directory = false, fallback = null) {
  if (gitTracks(root, name)) {
    console.error(`Left ${join(root, name)} in place: Git tracks files there.`);
    return false;
  }
  try {
    git(root, ['check-ignore', '-q', '--', directory ? name + '/' : name]);
    return true;
  } catch (error) {
    if (error.status !== 1) throw error;
    if (fallback) {
      try {
        git(root, ['check-ignore', '-q', '--', fallback + '/']);
        return true;
      } catch (fallbackError) {
        if (fallbackError.status !== 1) throw fallbackError;
      }
    }
    console.error(`Left ${join(root, name)} in place: Git does not ignore it.`);
    return false;
  }
}

function legacySpecs(source) {
  return entry(migrationRecord(source)) || readdirSync(source).some((name) =>
    name === 'requests.md' || name === 'board.md' || name.endsWith('.inbox.md') ||
    ['oneshot.md', 'program.json', 'plan.md'].some((file) => entry(join(source, name, file))?.isFile()));
}

function insideCheckout(root, options) {
  try {
    return Boolean(git(root, ['rev-parse', '--show-toplevel'], options).trimEnd());
  } catch (error) {
    if (!/not a git repository/i.test(error.stderr ?? '')) throw error;
    return false;
  }
}

function sources(found) {
  const items = new Map();
  function add(item) {
    const stat = entry(item.source);
    if (!stat) return;
    const source = stat.isSymbolicLink() ? item.source : realpathSync(item.source);
    const workspace = entry(workspacePath()) ? realpathSync(workspacePath()) : workspacePath();
    const home = entry(onerHome()) ? realpathSync(onerHome()) : onerHome();
    if (source === home || contains(source, workspace) || contains(workspace, source)) return;
    if (stat.isDirectory() || (item.target && stat.isFile())) items.set(source, { ...item, source });
    else console.error(`Left ${item.source} in place: expected ordinary files or directories.`);
  }
  for (const [root, repo] of found) {
    if (!repo && !entry(join(root, NEW)) && !entry(join(root, OLD))) continue;
    if (!repo) {
      // A checkout with external Git metadata can have no .git entry.
      if (insideCheckout(root) || (process.env.GIT_DIR && insideCheckout(root, { inheritRepository: true }))) continue;
    }
    const primary = repo?.primary ?? root;
    for (const kind of [NEW, OLD]) {
      const source = join(root, kind);
      const stat = entry(source);
      if (!stat) continue;
      const recognized = kind === OLD && stat.isDirectory() && legacySpecs(source);
      if (repo && !ignored(root, kind, true, recognized ? NEW : null)) continue;
      if (kind === OLD && !recognized) {
        console.error(`Left ${source} in place: no Oner state files identified this directory.`);
        continue;
      }
      add({ source, root: primary, kind, tracked: repo ? root : null });
    }
    if (!repo) continue;
    const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trimEnd();
    add({ source: join(common, 'oner'), root: primary, kind: 'guard' });
    const checkout = git(root, ['rev-parse', '--absolute-git-dir']).trimEnd();
    add({ source: join(checkout, 'launch.released.json'), root: primary, kind: 'sidecar', target: `ports/${digest(root)}.json` });
    if (entry(join(root, 'bin', 'build.mjs')) && entry(join(root, 'skills', 'oneshot', 'workspace.mjs'))) {
      for (const name of readdirSync(root)) {
        const cache = /^\.(build-state|update-check|panel-stats|panel-stats-prs)\.json$/.test(name);
        const temporary = name.startsWith('.local-clone-');
        if ((!cache && !temporary) || !ignored(root, name, temporary)) continue;
        const target = temporary ? null : name === '.build-state.json' ? `build/${digest(root)}.json` : name;
        add({ source: join(root, name), root: primary, kind: 'sidecar', target, tracked: root });
      }
    }
  }
  const machine = onerHome();
  const caches = [...new Set([process.env.XDG_CACHE_HOME, join(homedir(), '.cache')].filter(Boolean))];
  for (const cache of caches) {
    add({ source: join(cache, 'oner', 'devservers'), root: machine, kind: 'machine', target: join(machine, 'devservers') });
  }
  add({ source: join(homedir(), '.cache', 'oner-series-workers'), root: machine, kind: 'machine', target: join(machine, 'series-workers') });
  // Prefer the primary dispatcher's board and inboxes when names coincide.
  return [...items.values()].sort((a, b) => Number(dirname(b.source) === b.root) - Number(dirname(a.source) === a.root) ||
    Number(b.kind === NEW) - Number(a.kind === NEW) || a.source.localeCompare(b.source));
}

function sameRun(a, b) {
  const identity = (dir) => {
    const log = read(join(dir, 'oneshot.md'));
    if (log) return log.match(/^(?:Task|Branch|Base)\. .+/gm)?.join('\n') ?? null;
    return null;
  };
  return identity(a) !== null && identity(a) === identity(b);
}

// The untouched recovery copy includes hidden files, large binaries, and symlinks.
function snapshot(source, version) {
  const hash = fingerprint(source);
  if (!hash || hash.startsWith('link:')) throw new Error(`The source is missing or became a symlink: ${source}`);
  const archived = join(version, digest(hash));
  if (!entry(archived)) {
    mkdirSync(version, { recursive: true, mode: 0o700 });
    const staging = join(version, '.copying');
    rmSync(staging, { recursive: true, force: true });
    cpSync(source, staging, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    const mode = entry(staging).mode;
    chmodSync(staging, entry(staging).isDirectory() || (mode & 0o100) ? 0o700 : 0o600);
    if (fingerprint(staging) !== hash || fingerprint(source) !== hash) {
      throw new Error(`State changed during copy: ${source}. Stop older Oner sessions and retry.`);
    }
    renameSync(staging, archived);
  }
  if (fingerprint(archived) !== hash) throw new Error(`Recovery copy differs: ${archived}`);
  return { hash, archived };
}

function instanceOf(source) {
  const stat = lstatSync(source, { bigint: true });
  return `${stat.dev}:${stat.ino}:${stat.ctimeNs}`;
}

function prepare(item, reserved) {
  const dir = item.kind === 'machine' ? item.target : projectState(item.root, { create: true });
  const record = migrationRecord(item.source);
  const prior = json(record);
  const backup = snapshot(item.source, join(dirname(record), 'versions'));
  const instance = instanceOf(item.source);
  const paths = { ...prior?.paths };
  if (item.kind === 'sidecar') return { record, prior, next: { ...item, ...backup, instance, paths,
    destination: item.target ? join(dir, item.target) : null } };
  for (const [name, target] of Object.entries(paths)) reserved.set(target, join(backup.archived, name));
  for (const name of readdirSync(backup.archived).sort()) {
    if (Object.hasOwn(paths, name)) continue;
    // Keep Oner's own bookkeeping and old session latches out of live state.
    if (name.startsWith('.') || name.endsWith('.lock')) continue;
    const from = join(backup.archived, name);
    if (entry(from).isSymbolicLink()) continue;
    let to = join(dir, name);
    const occupied = reserved.get(to) ?? to;
    if (item.kind !== 'machine' && entry(occupied) && entry(from).isDirectory() && fingerprint(from) !== fingerprint(occupied) && !sameRun(from, occupied)) {
      const suffix = digest(item.source).slice(0, 10);
      to = join(dir, `${name}-${suffix}`);
    }
    paths[name] = to;
    reserved.set(to, from);
  }
  const next = { ...item, ...backup, instance, paths };
  return { record, prior, next };
}

const TEXT = /\.(?:md|json|txt|ya?ml|sh|mjs|js)$/i;
function textFile(file, stat) {
  if (!stat?.isFile() || stat.size > 1024 * 1024 || !TEXT.test(file)) return null;
  const bytes = readFileSync(file);
  return isUtf8(bytes) && !bytes.includes(0) ? bytes.toString('utf8') : null;
}

const isBoundary = (next) => !next || /[/\s"'\x60,;:)\]}>]/.test(next);

function aliases(records) {
  return records.flatMap(({ source, paths }) => {
    const home = relative(homedir(), source);
    const spellings = home.startsWith('..') ? [source] : [source, `~/${home}`, `$HOME/${home}`, '${HOME}/' + home];
    return spellings.flatMap((prefix) => Object.entries(paths).map(([name, dest]) => [`${prefix}/${name}`, dest]));
  }).sort((a, b) => b[0].length - a[0].length);
}

function rewrite(text, mapping) {
  for (const [before, after] of mapping) {
    let at = text.indexOf(before);
    while (at !== -1) {
      const end = at + before.length;
      if (isBoundary(text[end])) {
        text = text.slice(0, at) + after + text.slice(end);
        at += after.length;
      } else {
        at = end;
      }
      at = text.indexOf(before, at);
    }
  }
  return text;
}

function mergeRequests(to, incoming, previous) {
  const lines = (text) => (text ?? '').split(/\r?\n/).filter((line) => line.trim());
  const base = new Set(lines(previous));
  const next = new Set(lines(incoming));
  const live = lines(read(to)).filter((line) => !base.has(line) || next.has(line));
  const merged = [...new Set([...live, ...[...next].filter((line) => !base.has(line))])];
  if (merged.length) put(to, merged.join('\n') + '\n');
  else if (entry(to)?.isFile()) rmSync(to);
}

function rewriteFile(text, to, mapping, identity) {
  const rewritten = rewrite(text, mapping);
  if (!identity || basename(to) !== 'oneshot.md' || /^Task\. /m.test(rewritten)) return rewritten;
  return rewritten.replace(/^Lane\. .*$/m, (lane) => `${lane}\nTask. ${identity}`);
}

function install(from, to, previous, mapping, conflicts, identity) {
  const stat = entry(from);
  if (stat.isSymbolicLink()) return; // It is retained only in the recovery copy.
  const current = entry(to);
  const previousStat = previous && entry(previous);
  if (previousStat && fingerprint(previous) === fingerprint(from)) return;
  if (stat.isFile() && basename(to) === 'requests.md' && (!current || current.isFile())) {
    mergeRequests(to, rewrite(read(from), mapping), previousStat?.isFile() ? rewrite(read(previous), mapping) : null);
    return;
  }
  if (!current && previousStat) {
    conflicts.push({ live: to, original: from });
    return;
  }
  if (stat.isDirectory() && (!current || current.isDirectory())) {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(from).sort()) {
      if (name.startsWith('.') || name.endsWith('.lock')) continue;
      install(join(from, name), join(to, name), previous ? join(previous, name) : null, mapping, conflicts, identity);
    }
    return;
  }
  const text = textFile(from, stat);
  const rewritten = text === null ? null : rewriteFile(text, to, mapping, identity);
  const hash = rewritten === null ? fingerprint(from) : fileIdentity(stat, digest(rewritten));
  const live = fingerprint(to);
  if (live === hash) return;
  const base = previousStat?.isFile() ? fingerprint(previous) : null;
  const previousText = textFile(previous, previousStat);
  const rewrittenBase = previousText === null ? base : fileIdentity(previousStat, digest(rewriteFile(previousText, to, mapping, identity)));
  if (current && (!current.isFile() || (live !== base && live !== rewrittenBase))) {
    conflicts.push({ live: to, original: from });
    return;
  }
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  if (rewritten !== null && rewritten !== text) {
    put(to, rewritten, (stat.mode & 0o100) ? 0o700 : 0o600);
  } else {
    const temp = join(dirname(to), `.migration-${randomUUID()}`);
    try {
      copyFileSync(from, temp);
      chmodSync(temp, (stat.mode & 0o100) ? 0o700 : 0o600);
      renameSync(temp, to);
    } finally {
      rmSync(temp, { force: true });
    }
  }
}

function hasLegacyLog(target, records) {
  return [...records.values()].some(({ source, paths }) => Object.entries(paths).some(([name, path]) =>
    path === target && entry(join(source, name, 'oneshot.md'))?.isFile()));
}

function wasRetired(record) {
  const dir = join(dirname(dirname(record.archived)), 'retired');
  if (!entry(dir)) return false;
  return readdirSync(dir).some((token) => {
    const plan = json(join(migration(), 'plans', token + '.json'));
    return plan?.some(({ source, hash, instance }) =>
      source === record.source && hash === record.hash && instance === record.instance);
  });
}

function retireMissingLog(old, target, root, mapping, conflicts, identity, records) {
  const prior = join(old, 'oneshot.md');
  if (!entry(prior)?.isFile() || hasLegacyLog(target, records)) return;
  const live = join(target, 'oneshot.md');
  const text = read(live);
  const stopped = 'Status. stopped: Legacy run was removed during migration';
  if (!text) return;
  if (text.split('\n').includes(stopped)) {
    if (repoInfo(root)) save(live, { root });
    return;
  }
  if (!/^Status\. (running|waiting)$/m.test(text)) return;
  const previous = rewriteFile(read(prior), live, mapping, identity);
  if (text !== previous) {
    conflicts.push({ live, original: prior });
    return;
  }
  put(live, text.replace(/^Status\. (running|waiting)$/m, stopped));
  if (repoInfo(root)) save(live, { root });
}

function importState(roots, recursive) {
  const reserved = new Map();
  const discovered = discover(roots, recursive);
  const imports = sources(discovered).map((item) => prepare(item, reserved));
  const records = new Map(imports.map(({ next }) => [next.source, next]));
  for (const name of readdirSync(migration())) {
    const record = json(join(migration(), name, 'current.json'));
    if (record && !records.has(record.source)) records.set(record.source, record);
  }
  const mapping = aliases([...records.values()]);
  // Record the destination before materializing any files, so an interrupted copy
  // resumes at the same path even when another checkout used the same folder name.
  for (const { record, prior, next } of imports) {
    if (prior?.hash !== next.hash) {
      next.previous = prior?.complete ? prior.archived : prior?.previous;
      put(record, JSON.stringify(next));
    } else {
      next.previous = prior.previous;
    }
  }
  const plan = [];
  const recordConflicts = (conflicts) => {
    for (const conflict of conflicts) {
      const { live } = conflict;
      if (/^(?:board\.md|.*\.inbox\.md|oneshot\.md|program\.json|plan\.md|spec\.md)$/.test(basename(live)) || live.includes('/release/')) {
        const marker = migrationConflict(live);
        if (marker) put(marker, JSON.stringify(conflict));
      }
    }
  };
  for (const { record, prior, next } of imports) {
    const conflicts = [];
    if (!prior?.complete || prior.hash !== next.hash) {
      if (next.destination) install(next.archived, next.destination, next.previous, mapping, conflicts);
      for (const [name, target] of Object.entries(next.paths)) {
        const source = join(next.archived, name);
        const old = next.previous ? join(next.previous, name) : null;
        const log = basename(target) !== name && (read(join(source, 'oneshot.md')) ?? (old && read(join(old, 'oneshot.md'))));
        const id = log && taskId(log, repoKey(next.root), name);
        if (old) retireMissingLog(old, target, next.root, mapping, conflicts, id, records);
        if (!entry(source)) {
          if (name === 'requests.md' && old && entry(old)?.isFile() && entry(target)?.isFile()) {
            mergeRequests(target, null, rewrite(read(old), mapping));
          }
          continue;
        }
        install(source, target, old, mapping, conflicts, id);
      }
      recordConflicts(conflicts);
      put(record, JSON.stringify({ ...next, complete: true, conflicts }));
    } else {
      conflicts.push(...(prior.conflicts ?? []));
      if (prior.instance !== next.instance) put(record, JSON.stringify({ ...prior, instance: next.instance, missingProcessed: false }));
    }
    for (const { live, original } of conflicts) {
      const marker = migrationConflict(live);
      if (prior?.complete && prior.hash === next.hash && marker && !entry(marker)) continue;
      console.error(`Kept both versions of ${live}; compare with ${original}.`);
    }
    plan.push({ source: next.source, archived: next.archived, hash: next.hash, instance: next.instance, tracked: next.tracked ?? null });
  }
  // An old writer can remove the directory itself. A removed checkout,
  // or a directory retired by confirmation, still has resumable state.
  for (const record of records.values()) {
    if (!record.complete || record.missingProcessed || entry(record.source) || !entry(dirname(record.source))?.isDirectory() ||
        ![NEW, OLD].includes(record.kind)) continue;
    const scoped = discovered.has(record.root) || discovered.has(dirname(record.source));
    if (!scoped || wasRetired(record)) continue;
    const conflicts = [];
    for (const [name, target] of Object.entries(record.paths)) {
      const old = join(record.archived, name);
      const log = basename(target) !== name && read(join(old, 'oneshot.md'));
      const id = log && taskId(log, repoKey(record.root), name);
      retireMissingLog(old, target, record.root, mapping, conflicts, id, records);
    }
    recordConflicts(conflicts);
    for (const { live, original } of conflicts) console.error(`Kept both versions of ${live}; compare with ${original}.`);
    put(migrationRecord(record.source), JSON.stringify({ ...record, missingProcessed: true }));
  }
  if (!plan.length) {
    console.log('No legacy Oner directories found.');
    return;
  }
  const token = digest(JSON.stringify(plan));
  put(join(migration(), 'plans', token + '.json'), JSON.stringify(plan));
  console.log(`Verified ${plan.length} local recovery copies in ${migration()}.`);
  console.log(`After switching all sessions to the new Oner install, run: migrate.mjs --confirm ${token}`);
}

function retire(token) {
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) throw new Error('Pass the confirmation token printed by migrate.mjs.');
  const plan = json(join(migration(), 'plans', token + '.json'));
  if (!plan || digest(JSON.stringify(plan)) !== token) throw new Error('Unknown migration plan. Run migrate.mjs again.');
  const pending = [];
  let otherDisk = false;
  for (const { source, archived, hash, instance, tracked } of plan) {
    const retired = join(dirname(dirname(archived)), 'retired', token);
    if (fingerprint(archived) !== hash) throw new Error(`Recovery copy differs: ${archived}`);
    if (!entry(source) && fingerprint(retired) === hash) continue;
    if (fingerprint(source) !== hash || instanceOf(source) !== instance || entry(retired)) throw new Error(`State changed since verification: ${source}. Run migrate.mjs again.`);
    if (tracked && gitTracks(tracked, basename(source))) {
      throw new Error(`Git now tracks files in ${source}.`);
    }
    mkdirSync(dirname(retired), { recursive: true, mode: 0o700 });
    if (entry(source).dev !== entry(dirname(retired)).dev) {
      console.error(`Cannot move ${source} across filesystems. Its verified recovery copy is at ${archived}; the source stays in place.`);
      otherDisk = true;
      continue;
    }
    pending.push({ source, retired, hash });
  }
  for (const { source, retired, hash } of pending) {
    renameSync(source, retired);
    if (fingerprint(retired) !== hash) {
      throw new Error(`The source changed during cleanup. Its latest contents were retained at ${retired}.`);
    }
  }
  console.log(`Moved ${pending.length} verified legacy paths. All versions remain private in ${migration()}.`);
  if (otherDisk) process.exitCode = 2;
}

function main(args) {
  if (args[0] !== '--locked') {
    const result = runLocked([script, '--locked', ...args], [join(migration(), '.lock')]);
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = result.status ?? 1;
    return;
  }
  args.shift();
  if (args[0] === '--confirm' && args.length === 2) retire(args[1]);
  else if (args[0] === '--resolve' && args.length === 2) {
    const marker = migrationConflict(resolve(args[1]));
    if (!marker || !entry(marker)) throw new Error('No unresolved migration conflict for this path.');
    rmSync(marker);
    console.log('Recorded the chosen live version. The recovery copy is still available.');
  } else if (args[0] === '--tree' && args.length > 1) importState(args.slice(1).map(resolvePath), true);
  else if (args.every((value) => !value.startsWith('--'))) importState(args.length ? args.map(resolvePath) : [projectRoot()], false);
  else throw new Error('Usage: migrate.mjs [<project> ... | --tree <folder> ... | --confirm <token> | --resolve <live-path>]');
}

const resolvePath = (path) => resolve(path);
if (process.argv[1] && realpathSync(process.argv[1]) === script) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
