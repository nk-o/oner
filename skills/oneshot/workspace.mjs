#!/usr/bin/env node
// The local workspace keeps a copy of every oneshot run outside any checkout and any install,
// so a run survives deleting its checkout or reinstalling oner and resumes in another checkout
// or client. run.mjs saves after each write and restores a missing run, hook.sh saves at each
// session start and turn end, and these commands cover a host without hooks.
//
//   workspace.mjs save [--log <path>] [--client <name>] [--force]
//   workspace.mjs import [<root>...]
//   workspace.mjs resume [--task <id>] [--hook]
//   workspace.mjs list [--all]
//   workspace.mjs show <id>
//   workspace.mjs where
//   workspace.mjs connect <private Git URL> | connect --personal
//   workspace.mjs context [--hook]
//   workspace.mjs sync
//   workspace.mjs project <list|show|add|repo|set|use> ...
//   workspace.mjs rule <show|add|set|remove> <project> ...
//   workspace.mjs rules --ack [--task <id> --revision <revision>]
//   workspace.mjs task <list|show|refresh|add|set|entry|start|pause|release|finish|archive|reopen> ...
//
// The team commands are in team.mjs.
//
// A task's files are stored by content hash and task.json names the current set, so a save
// cut off anywhere leaves the previous set whole. Each checkout remembers the version it last
// synced and the files it held then: a copy unchanged since then is behind and changes
// nothing, and a copy changed while another checkout saved a newer version is kept aside
// whole as a conflict. The repository's .oner/requests.md merges by line the same way.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { commit } from './state-lock.mjs';
import { createTeam, TeamRefusal, teamCommand } from './team.mjs';

class Refusal extends Error {}

// Captures and recordings can be large; a run's text state is far below this.
const MAX_FILE = 5 * 1024 * 1024;
const OPEN = new Set(['running', 'waiting', 'series']);

export function store() {
  return resolve(process.env.ONER_WORKSPACE ??
    join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'oner', 'workspace'));
}

const sha = (data) => createHash('sha256').update(data).digest('hex');

function gitq(cwd, ...args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

export function normalizeRemote(url) {
  const trim = (text) => text.replace(/\/+$/, '').replace(/\.git$/, '');
  const text = url.trim();
  const scp = /^[^/@:]+@([^/:]+):(.+)$/.exec(text);
  if (scp) return `${scp[1].toLowerCase()}/${trim(scp[2])}`;
  const web = /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(text);
  if (web && !/^file:/i.test(text)) return `${web[1].toLowerCase()}/${trim(web[2])}`;
  let path = text.replace(/^file:\/\//i, '');
  try {
    path = realpathSync(path);
  } catch {}
  return `file:${trim(path)}`;
}

// The same repository in any clone, whatever its folder is called.
export function repoKey(root) {
  const url = gitq(root, 'remote', 'get-url', 'origin');
  if (url) return normalizeRemote(url);
  const first = gitq(root, 'rev-list', '--max-parents=0', 'HEAD').split('\n').filter(Boolean).sort()[0];
  if (first) return `commit:${first}`;
  return `path:${realpathSync(gitq(root, 'rev-parse', '--path-format=absolute', '--git-common-dir') || root)}`;
}

const header = (lines, name) => lines.find((line) => line.startsWith(`${name}. `))?.slice(name.length + 2).trim();

function section(lines, name) {
  const start = lines.findIndex((line) => line.trimEnd() === `## ${name}`);
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).filter((line) => line.trim());
}

export function taskId(text, repo, folder) {
  const lines = text.split('\n');
  const key = [repo, folder, header(lines, 'Branch') ?? '', header(lines, 'Base') ?? ''].join('\0');
  return header(lines, 'Task') ?? `t${sha(key).slice(0, 15)}`;
}

const setKey = (files) => sha(JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))));
const writerOf = (root) => `${hostname()}:${realpathSync(root)}`;

function writeAtomic(path, data, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = join(dirname(path), `.ws-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, data, { flag: 'wx', mode });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return null;
  }
}

function walk(dir, prefix = '') {
  const files = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name.endsWith('.lock')) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...walk(join(dir, entry.name), rel));
    else if (entry.isFile()) files.push(rel);
  }
  return files;
}

const taskDir = (id) => join(store(), 'tasks', id);
const readTask = (id) => {
  const raw = readText(join(taskDir(id), 'task.json'));
  return { raw, task: raw ? JSON.parse(raw) : null };
};
export const hasTask = (id) => readTask(id).task !== null;

export function tasks() {
  let names;
  try {
    names = readdirSync(join(store(), 'tasks'));
  } catch {
    return [];
  }
  return names.map((id) => readTask(id).task).filter(Boolean);
}

function update(id, change) {
  const file = join(taskDir(id), 'task.json');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { raw, task } = readTask(id);
    const next = change(task);
    if (next === null) return task;
    mkdirSync(taskDir(id), { recursive: true, mode: 0o700 });
    if (commit([{ file, raw, next: `${JSON.stringify(next, null, 2)}\n` }], [join(taskDir(id), '.lock')])) return next;
  }
  throw new Error(`The workspace record ${id} kept changing under this save.`);
}

function repoDir(repo) {
  return join(store(), 'repos', sha(repo).slice(0, 16));
}

// Copy a run folder into the workspace. Returns { id, outcome }: saved, unchanged, or conflict.
export function save(log, { client, force = false, now = new Date().toISOString() } = {}) {
  const folderPath = dirname(resolve(log));
  const root = gitq(folderPath, 'rev-parse', '--show-toplevel');
  if (!root) throw new Refusal(`Not inside a Git checkout: ${folderPath}`);
  const text = readFileSync(log, 'utf8');
  const lines = text.split('\n');
  const branch = header(lines, 'Branch');
  if (!branch) throw new Refusal(`Not a run log: ${log}`);
  const repo = repoKey(root);
  const folder = basename(folderPath);
  const id = taskId(text, repo, folder);
  const dir = taskDir(id);
  const files = {};
  const skipped = [];
  for (const rel of walk(folderPath)) {
    const path = join(folderPath, rel);
    if (statSync(path).size > MAX_FILE) {
      skipped.push(rel);
      continue;
    }
    const data = readFileSync(path);
    const hash = sha(data);
    const blob = join(dir, 'blobs', hash);
    if (!lstatSync(blob, { throwIfNoEntry: false })) writeAtomic(blob, data);
    files[rel] = hash;
  }
  const status = header(lines, 'Status') ?? 'running';
  const state = OPEN.has(status.split(':')[0]) ? 'open' : 'archived';
  const checkout = realpathSync(root);
  const machine = hostname();
  const held = setKey(files);
  let outcome;
  update(id, (task) => {
    outcome = 'unchanged';
    const attempts = (task?.attempts ?? []).map((a) => ({ ...a }));
    let attempt = attempts.find((a) => a.host === machine && a.checkout === checkout);
    const known = Boolean(attempt);
    if (!attempt) attempts.push(attempt = { host: machine, checkout, client: client ?? null, first: now, last: now });
    const renamed = Boolean(client && attempt.client !== client);
    if (renamed) attempt.client = client;
    const rev = task?.rev ?? 0;
    // A record from before checkouts kept their version: the checkout that wrote it last is in sync.
    if (known && task.rev === undefined && task.writer === `${machine}:${checkout}`) attempt.rev = rev;
    const current = task ? setKey(task.files) : null;
    const synced = attempt.held !== undefined && attempt.rev === rev && attempt.held === held;
    // Behind: nothing changed here since this checkout last synced, so a newer version stays.
    if (task && !force && current !== held && attempt.held === held) {
      if (!renamed) return null;
      return { ...task, attempts };
    }
    if (task && !force && current !== held && attempt.rev !== rev) {
      // Both this copy and the stored one changed since this checkout last synced.
      outcome = 'conflict';
      const conflicts = task.conflicts ?? [];
      if (conflicts.some((c) => setKey(c.files) === held)) {
        if (known && !renamed) return null;
        return { ...task, attempts };
      }
      return { ...task, attempts, conflicts: [...conflicts, { at: now, host: machine, checkout, files }] };
    }
    // Taking this copy on purpose keeps the version it replaces aside.
    const replaced = task && force && current !== held && attempt.rev !== rev &&
      !(task.conflicts ?? []).some((c) => setKey(c.files) === current)
      ? [{ at: now, host: null, checkout: null, files: task.files }] : [];
    const changed = !task || current !== held || task.status !== status || task.branch !== branch || task.folder !== folder;
    if (!changed && synced && !renamed) return null;
    if (changed) outcome = 'saved';
    attempt.last = now;
    attempt.rev = changed ? rev + 1 : rev;
    attempt.held = held;
    return {
      id, repo, branch, folder, lane: header(lines, 'Lane') ?? null, status, state,
      goal: section(lines, 'Requests')[0]?.replace(/^- \[[ x]\] /, '').slice(0, 200) ?? null,
      created: task?.created ?? now, updated: changed ? now : task.updated, rev: attempt.rev,
      files, skipped, attempts, conflicts: [...(task?.conflicts ?? []), ...replaced],
    };
  });
  syncAsks(root, repo);
  return { id, outcome };
}

// Merge this checkout's .oner/requests.md into the repository's stored copy by line: a line
// this checkout added since it last synced is added, one it removed is removed, and a
// checkout that never held the file removes nothing.
function syncAsks(root, repo, { pull = false } = {}) {
  const file = join(repoDir(repo), 'requests.md');
  const seenFile = join(repoDir(repo), 'requests.seen.json');
  const local = join(root, '.oner', 'requests.md');
  const writer = writerOf(root);
  const lines = (text) => (text ?? '').split('\n').map((line) => line.trimEnd()).filter(Boolean);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const stored = readText(file);
    const seenRaw = readText(seenFile);
    const seen = seenRaw ? JSON.parse(seenRaw) : {};
    let mine = readText(local);
    let next = stored;
    if (pull && mine === null && stored !== null) {
      writeAtomic(local, stored, 0o644);
      mine = stored;
    } else if (mine !== stored && (writer in seen || mine !== null)) {
      const base = lines(seen[writer]);
      const ours = lines(mine);
      const removed = new Set(base.filter((line) => !ours.includes(line)));
      const theirs = lines(stored).filter((line) => !removed.has(line));
      const merged = [...theirs, ...ours.filter((line) => !base.includes(line) && !theirs.includes(line))];
      next = merged.length ? `${merged.join('\n')}\n` : null;
    }
    if (next === stored && (seen[writer] === mine || (mine === null && !(writer in seen)))) return;
    mkdirSync(repoDir(repo), { recursive: true, mode: 0o700 });
    const changes = [{ file: seenFile, raw: seenRaw, next: `${JSON.stringify({ ...seen, [writer]: mine }, null, 2)}\n` }];
    if (stored !== null || next !== null) changes.push({ file, raw: stored, next });
    if (!commit(changes, [join(repoDir(repo), '.lock')])) continue;
    return;
  }
  throw new Error('The stored requests kept changing under this save.');
}

export function ensureIgnored(root) {
  const path = join(root, '.gitignore');
  const ignore = readText(path) ?? '';
  if (ignore.split(/\r?\n/).includes('.oner/')) return;
  const newline = ignore.includes('\r\n') ? '\r\n' : '\n';
  const separator = ignore && !ignore.endsWith('\n') ? newline : '';
  const mode = statSync(path, { throwIfNoEntry: false })?.mode;
  writeAtomic(path, ignore + separator + '.oner/' + newline, mode ?? 0o644);
}

// Write a stored run back into a checkout's .oner/. A folder there that already holds this
// run is the live copy and stays; a folder of the same name holding another run moves the
// restored one to the next free number, with a Task. line so it keeps its identity.
export function restore(root, task) {
  const oner = join(root, '.oner');
  const blob = (hash) => readFileSync(join(taskDir(task.id), 'blobs', hash));
  const existing = readText(join(oner, task.folder, 'oneshot.md'));
  if (existing !== null && taskId(existing, task.repo, task.folder) === task.id) {
    return { path: join(oner, task.folder, 'oneshot.md'), restored: false };
  }
  let folder = task.folder;
  let text = blob(task.files['oneshot.md']).toString('utf8');
  if (existing !== null) {
    const numbers = readdirSync(oner).map((name) => /^(\d{3})-/.exec(name)?.[1]).filter(Boolean).map(Number);
    folder = `${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}-${task.folder.replace(/^\d{3}-/, '')}`;
  }
  if (!header(text.split('\n'), 'Task') && folder !== task.folder) {
    text = text.replace(/^(Lane\. .*)$/m, `$1\nTask. ${task.id}`);
  }
  ensureIgnored(root);
  for (const [rel, hash] of Object.entries(task.files)) {
    const target = join(oner, folder, ...rel.split('/'));
    if (!target.startsWith(join(oner, folder) + sep)) continue;
    writeAtomic(target, rel === 'oneshot.md' ? text : blob(hash), 0o644);
  }
  // The restored copy is in sync with the version it came from, so it is not taken for behind.
  const written = Object.fromEntries(Object.entries(task.files).map(([rel, hash]) =>
    [rel, rel === 'oneshot.md' ? sha(text) : hash]));
  const checkout = realpathSync(root);
  update(task.id, (stored) => {
    if (!stored) return null;
    const now = new Date().toISOString();
    const attempts = stored.attempts.filter((a) => !(a.host === hostname() && a.checkout === checkout));
    const before = stored.attempts.find((a) => a.host === hostname() && a.checkout === checkout);
    attempts.push({ host: hostname(), checkout, client: before?.client ?? null, first: before?.first ?? now, last: now,
      rev: task.rev ?? 0, held: setKey(written) });
    return { ...stored, attempts };
  });
  syncAsks(root, task.repo, { pull: true });
  return { path: join(oner, folder, 'oneshot.md'), restored: true };
}

const byUpdated = (a, b) => (b.updated ?? '').localeCompare(a.updated ?? '');

// The open run for this checkout's repository and branch, restored into it when missing.
export function resumeBranch(root, branch) {
  if (!branch || branch === 'HEAD') return null;
  const repo = repoKey(root);
  // A log handed to a series program is the program's, and only resume --task brings it back.
  const [task] = tasks().filter((t) => ['running', 'waiting'].includes(t.status) && t.repo === repo && t.branch === branch)
    .sort(byUpdated);
  return task ? { task, ...restore(root, task) } : null;
}

function clip(text, size = 160) {
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
}

// A short account of one task: enough to resume, bounded whatever the run's size.
export function summary(task) {
  const text = task.files['oneshot.md'] ? readFileSync(join(taskDir(task.id), 'blobs', task.files['oneshot.md']), 'utf8') : '';
  const lines = text.split('\n');
  const next = section(lines, 'Lane').find((line) => line.startsWith('- [ ] '))?.slice(6);
  const asks = section(lines, 'Requests').filter((line) => line.startsWith('- [ ] ')).map((line) => line.slice(6));
  const checks = section(lines, 'Checks').slice(-5);
  const last = [...task.attempts].sort((a, b) => b.last.localeCompare(a.last))[0];
  const out = [
    `Task ${task.id}: ${task.state === 'open' ? task.status : `archived (${task.status})`}, branch ${task.branch}, ${task.lane ?? 'no'} lane`,
    `Goal: ${clip(task.goal ?? 'none')}`,
    `Next step: ${next ?? 'none'}`,
    `Open requests: ${asks.length}${asks.length ? `\n${asks.slice(0, 5).map((a) => `- ${clip(a)}`).join('\n')}` : ''}`,
    `Latest checks:${checks.length ? `\n${checks.slice(0, 5).map((c) => clip(c, 200)).join('\n')}` : ' none'}`,
    `Last saved ${task.updated} from ${last?.host ?? 'unknown'}${last ? `:${last.checkout}` : ''}`,
  ];
  const aside = task.conflicts?.at(-1);
  if (aside) out.push(`Conflicts kept aside: ${task.conflicts.length}, the latest ${aside.host ? `from ${aside.host}:${aside.checkout}` : 'the version a forced save replaced'}`);
  return out.join('\n');
}

function find(id) {
  const { task } = /^[\w-]+$/.test(id) ? readTask(id) : { task: null };
  if (!task) throw new Refusal(`No task ${id} in the local workspace (${store()}).`);
  return task;
}

function checkoutRoot() {
  return gitq(process.cwd(), 'rev-parse', '--show-toplevel') || null;
}

function main([command, ...args]) {
  const flag = (name) => {
    const index = args.indexOf(name);
    if (index === -1) return undefined;
    const [, value] = args.splice(index, 2);
    if (value === undefined) throw new Refusal(`${name} needs a value.`);
    return value;
  };
  const toggle = (name) => {
    const index = args.indexOf(name);
    if (index !== -1) args.splice(index, 1);
    return index !== -1;
  };
  switch (command) {
    case 'where':
      return `${store()}\n`;
    case 'save': {
      const log = flag('--log');
      const client = flag('--client');
      const force = toggle('--force');
      const path = log ? resolve(log) : null;
      if (!path) throw new Refusal('Usage: workspace.mjs save --log <path> [--client <name>] [--force]');
      const { id, outcome } = save(path, { client, force });
      return `${outcome} ${id}\n`;
    }
    case 'import': {
      const roots = args.length ? args.map((a) => resolve(a)) : (() => {
        const root = checkoutRoot();
        if (!root) throw new Refusal('Run inside a checkout, or name the roots to import.');
        const worktrees = gitq(root, 'worktree', 'list', '--porcelain').split('\n')
          .filter((line) => line.startsWith('worktree ')).map((line) => line.slice(9));
        return worktrees.length ? worktrees : [root];
      })();
      const counts = { saved: 0, unchanged: 0, conflict: 0 };
      for (const root of roots) {
        let names;
        try {
          names = readdirSync(join(root, '.oner'));
        } catch {
          continue;
        }
        for (const name of names.filter((n) => !n.startsWith('.'))) {
          const log = join(root, '.oner', name, 'oneshot.md');
          const text = readText(log);
          if (text === null || !header(text.split('\n'), 'Branch')) continue;
          counts[save(log).outcome] += 1;
        }
      }
      return `imported ${counts.saved}, unchanged ${counts.unchanged}, conflicts ${counts.conflict}\n`;
    }
    case 'resume': {
      const id = flag('--task');
      const hook = toggle('--hook');
      const root = checkoutRoot();
      if (id) {
        const task = find(id);
        if (!root) throw new Refusal('Run inside a checkout of the task\'s repository.');
        if (repoKey(root) !== task.repo) throw new Refusal(`Task ${id} belongs to another repository: ${task.repo}`);
        const { path, restored } = restore(root, task);
        return `${restored ? 'Restored' : 'Already here'}: ${relative(root, path)}\n${summary(task)}\n`;
      }
      if (!root) return hook ? '' : 'Not inside a checkout.\n';
      const branch = gitq(root, 'rev-parse', '--abbrev-ref', 'HEAD');
      const found = resumeBranch(root, branch);
      if (found?.restored) return `Restored this branch's run from the local workspace into ${relative(root, found.path)}.\n${summary(found.task)}\n`;
      // A session start stays quiet about other branches: a removed worktree whose run never
      // closed would otherwise be named in every session of the repository.
      if (hook) return '';
      if (found) return `${summary(found.task)}\n`;
      const repo = repoKey(root);
      const orphans = tasks().filter((t) => t.state === 'open' && t.repo === repo && t.attempts.every((a) => a.host !== hostname() ||
        !statSync(a.checkout, { throwIfNoEntry: false }))).sort(byUpdated);
      if (!orphans.length) return 'No open run in the local workspace for this branch.\n';
      return `Open runs of this repository whose checkouts are gone, kept in the local workspace. Restore one with \`workspace.mjs resume --task <id>\` on its branch:\n${
        orphans.slice(0, 5).map((t) => `- ${t.id} ${t.branch}: ${clip(t.goal ?? '', 100)}`).join('\n')}\n`;
    }
    case 'list': {
      const all = toggle('--all');
      const root = checkoutRoot();
      const repo = root ? repoKey(root) : null;
      const rows = tasks().filter((t) => all || (t.state === 'open' && (!repo || t.repo === repo))).sort(byUpdated);
      if (!rows.length) return 'No tasks.\n';
      return rows.map((t) => `${t.id}  ${t.state === 'open' ? t.status : 'archived'}  ${t.branch}  ${t.updated}  ${clip(t.goal ?? '', 80)}${all ? `  ${t.repo}` : ''}`).join('\n') + '\n';
    }
    case 'show': {
      const [id] = args;
      if (!id) throw new Refusal('Usage: workspace.mjs show <id>');
      return `${summary(find(id))}\n`;
    }
    default: {
      const root = checkoutRoot();
      const out = teamCommand(createTeam(store()), command, args, { repo: root ? repoKey(root) : null, normalize: normalizeRemote, root });
      if (out !== null) return out;
      throw new Refusal('Usage: workspace.mjs <save|import|resume|list|show|where|connect|context|sync|project|rule|rules|task> [arguments]');
    }
  }
}

// An install can reach this file through a symlink, and import.meta.url is always the real path.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message.trimEnd());
    process.exitCode = error instanceof Refusal || error instanceof TeamRefusal ? 2 : 1;
  }
}

export { Refusal as WorkspaceRefusal };
