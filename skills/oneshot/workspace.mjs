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
//
// A task's files are stored by content hash and task.json names the current set, so a save
// cut off anywhere leaves the previous set whole. A save that would drop a ticked step, a
// ticked request, or a decision the stored log holds is kept aside as a conflict instead.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { commit } from './state-lock.mjs';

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

// Lines a later state of the same run keeps: a step or request once ticked stays ticked
// unless the run reopened it, and a decision stays.
const facts = (text) => text.split('\n').map((line) => line.trimEnd()).filter((line) => /^- \[x\] |^decided: /.test(line));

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
  const writer = `${machine}:${checkout}`;
  let outcome;
  update(id, (task) => {
    outcome = 'unchanged';
    const attempts = [...(task?.attempts ?? [])];
    let attempt = attempts.find((a) => a.host === machine && a.checkout === checkout);
    const known = Boolean(attempt);
    if (!attempt) attempts.push(attempt = { host: machine, checkout, client: client ?? null, first: now, last: now });
    const renamed = Boolean(client && attempt.client !== client);
    if (renamed) attempt.client = client;
    // The checkout that wrote last edits its own copy freely, a lane switch or a hand edit
    // included. Another checkout is checked, because its copy may be behind.
    const stored = task?.files?.['oneshot.md'] && readText(join(dir, 'blobs', task.files['oneshot.md']));
    if (stored !== null && stored !== undefined && !force && task.writer && task.writer !== writer) {
      const incoming = new Set(facts(text));
      if (facts(stored).some((line) => !incoming.has(line))) {
        const same = (task.conflicts ?? []).some((c) => c.files['oneshot.md'] === files['oneshot.md']);
        outcome = 'conflict';
        if (same && known) return null;
        attempt.last = now;
        return { ...task, attempts, conflicts: same ? task.conflicts : [...(task.conflicts ?? []), { at: now, host: machine, checkout, files }] };
      }
    }
    const changed = !task || JSON.stringify(task.files) !== JSON.stringify(files) || task.status !== status ||
      task.branch !== branch || task.folder !== folder;
    if (!changed && known && !renamed) return null;
    if (changed) outcome = 'saved';
    attempt.last = now;
    return {
      id, repo, branch, folder, lane: header(lines, 'Lane') ?? null, status, state,
      goal: section(lines, 'Requests')[0]?.replace(/^- \[[ x]\] /, '').slice(0, 200) ?? null,
      created: task?.created ?? now, updated: changed ? now : task.updated,
      files, skipped, writer: changed ? writer : task.writer ?? writer, attempts, conflicts: task?.conflicts ?? [],
    };
  });
  const asks = readText(join(root, '.oner', 'requests.md'));
  const asksFile = join(repoDir(repo), 'requests.md');
  // A copy kept aside as behind carries asks that may be behind too.
  if (outcome !== 'conflict' && asks !== null && asks !== readText(asksFile)) writeAtomic(asksFile, asks);
  return { id, outcome };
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
  const asks = readText(join(repoDir(task.repo), 'requests.md'));
  if (asks !== null && readText(join(oner, 'requests.md')) === null) writeAtomic(join(oner, 'requests.md'), asks, 0o644);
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
  if (task.conflicts?.length) out.push(`Conflicts kept aside: ${task.conflicts.length}, the latest from ${task.conflicts.at(-1).host}:${task.conflicts.at(-1).checkout}`);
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
    default:
      throw new Refusal('Usage: workspace.mjs <save|import|resume|list|show|where> [arguments]');
  }
}

// An install can reach this file through a symlink, and import.meta.url is always the real path.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message.trimEnd());
    process.exitCode = error instanceof Refusal ? 2 : 1;
  }
}

export { Refusal as WorkspaceRefusal };
