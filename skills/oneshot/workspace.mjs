#!/usr/bin/env node
// The local workspace keeps a copy of every oneshot run in Oner's data directory,
// so a run survives deleting its checkout or reinstalling oner and resumes in another checkout
// or client. run.mjs saves after each write and restores a missing run, hook.sh saves at each
// session start and turn end, and these commands cover a host without hooks.
//
//   workspace.mjs save [--log <path>] [--client <name>] [--force]
//   workspace.mjs import [<root>...]
//   workspace.mjs resume [--task <id>] [--hook]
//   workspace.mjs list [--all]    # current branch, or every local run
//   workspace.mjs show <id>
//   workspace.mjs cleanup <id> [--confirm <preview-token>]
//   workspace.mjs where
//   workspace.mjs connect <private Git URL> [--workspace name] [--full] | connect --personal
//   workspace.mjs access [list|status|personal|rules|team] [--origin host/owner/repo ...] [--workspace name]
//   workspace.mjs context [--hook]
//   workspace.mjs sync [--full]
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
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkMigrationConflict, projectRoot, projectState, relocatedPath, stateProject } from './project-state.mjs';
import { workspacePath as store } from './oner-home.mjs';
import { commit, runLocked } from './state-lock.mjs';
import { TeamRefusal, teamCommand } from './team.mjs';

class Refusal extends Error {}

// Captures and recordings can be large; a run's text state is far below this.
const MAX_FILE = 5 * 1024 * 1024;
const OPEN = new Set(['running', 'waiting', 'series']);
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[\w-]+$/;

export { store };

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
  const web = /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+(?::\d+)?)\/(.+)$/i.exec(text);
  if (web && !/^file:/i.test(text)) return `${web[1].toLowerCase()}/${trim(web[2])}`;
  let path = text.replace(/^file:\/\//i, '');
  try {
    path = realpathSync(path);
  } catch {}
  return `file:${trim(path)}`;
}

// The same repository in any clone, whatever its folder is called.
export function teamRepoKey(root) {
  const url = gitq(root, 'remote', 'get-url', 'origin');
  if (url) return normalizeRemote(url);
  const first = gitq(root, 'rev-list', '--max-parents=0', 'HEAD').split('\n').filter(Boolean).sort()[0];
  if (first) return `commit:${first}`;
  return `path:${realpathSync(gitq(root, 'rev-parse', '--path-format=absolute', '--git-common-dir') || root)}`;
}

// Local history predates port-aware workspace permissions. Keep its persisted keys stable.
export function repoKey(root) {
  return teamRepoKey(root).replace(/^([^/:]+):\d+\//, '$1/');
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

function setKey(files, skipped = []) {
  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  return sha(JSON.stringify(skipped.length ? [entries, [...skipped].sort()] : entries));
}

function inboxState(value) {
  const match = /^(\d+) (.+)$/.exec(value ?? '');
  if (!match) return 'pending';
  let messages;
  try {
    messages = readText(relocatedPath(match[2]));
  } catch {
    return 'pending';
  }
  if (messages === null) return 'missing';
  return messages.split(/\r?\n/).filter((line) => line.trim()).length > Number(match[1]) ? 'pending' : 'drained';
}
const writerOf = (root) => `${hostname()}:${projectRoot(root)}`;

function writeAtomic(path, data, { mode = 0o600, exclusive = false } = {}) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = join(dirname(path), `.ws-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, data, { flag: 'wx', mode });
    if (exclusive) linkSync(temp, path);
    else renameSync(temp, path);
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
  } catch (error) {
    if (error.code === 'ENOENT') return files;
    throw error;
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
  const dir = join(store(), 'tasks');
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.map((id) => readTask(id).task).filter(Boolean);
}

function writeTask(id, task) {
  writeAtomic(join(taskDir(id), 'task.json'), `${JSON.stringify(task, null, 2)}\n`);
}

function lockedTask(id, operation, input, locks = []) {
  if (!ID.test(id)) throw new Refusal(`Invalid workspace task ID: ${id}`);
  const result = runLocked(['--input-type=module', '--eval', `
    import { readFileSync } from 'node:fs';
    import { taskTransaction } from ${JSON.stringify(import.meta.url)};
    taskTransaction(JSON.parse(readFileSync(0, 'utf8')));
  `], [...locks, join(taskDir(id), '.lock')], JSON.stringify({ id, operation, input }));
  const message = result.error?.message ?? (result.stderr.trim() || `Could not lock workspace task ${id}.`);
  if (result.status === 2) throw new Refusal(message);
  if (result.status !== 0) throw new Error(message);
  return JSON.parse(result.stdout);
}

function repoDir(repo) {
  return join(store(), 'repos', sha(repo).slice(0, 16));
}

// Copy a run folder into the workspace. Returns { id, outcome }: saved, unchanged, or conflict.
export function save(log, { root, client, force = false, now = new Date().toISOString() } = {}) {
  log = relocatedPath(resolve(log));
  checkMigrationConflict(log);
  const folderPath = dirname(log);
  const project = stateProject(log);
  root = root && (!project || projectRoot(root) === project) ? root : project;
  root ||= gitq(folderPath, 'rev-parse', '--show-toplevel');
  if (!root) throw new Refusal(`Not inside a Git checkout: ${folderPath}`);
  const repo = repoKey(root);
  const text = readFileSync(log, 'utf8');
  if (!header(text.split('\n'), 'Branch')) throw new Refusal(`Not a run log: ${log}`);
  const id = taskId(text, repo, basename(folderPath));
  const outcome = lockedTask(id, 'save', { log, root, repo, client, force, now });
  syncAsks(root, repo);
  return { id, outcome };
}

function snapshot(folderPath, name, text) {
  const files = {};
  const skipped = [];
  for (const rel of walk(folderPath)) {
    const path = join(folderPath, rel);
    const data = rel === name ? Buffer.from(text) : null;
    if ((data?.length ?? statSync(path).size) > MAX_FILE) {
      skipped.push(rel);
      continue;
    }
    files[rel] = sha(data ?? readFileSync(path));
  }
  return { files, skipped };
}

function saveTask(id, { log, root, repo, client, force, now }) {
  const folderPath = dirname(log);
  const folder = basename(folderPath);
  const name = basename(log);
  const text = readFileSync(log, 'utf8');
  const lines = text.split('\n');
  const branch = header(lines, 'Branch');
  if (!branch) throw new Refusal(`Not a run log: ${log}`);
  if (taskId(text, repo, folder) !== id) throw new Refusal('The run changed identity during save. Save it again.');
  const { files, skipped: localSkipped } = snapshot(folderPath, name, text);
  const status = header(lines, 'Status') ?? 'running';
  const state = OPEN.has(status.split(':')[0]) ? 'open' : 'archived';
  const checkout = projectRoot(root);
  const machine = hostname();
  const held = setKey(files, localSkipped);
  const { task } = readTask(id);
  const attempts = (task?.attempts ?? []).map((a) => ({ ...a }));
  let attempt = attempts.find((a) => a.host === machine && a.checkout === checkout && a.log === log) ??
    attempts.find((a) => a.host === machine && a.log && relocatedPath(a.log) === log) ??
    attempts.find((a) => a.host === machine && a.checkout === checkout);
  if (attempt) attempt.checkout = checkout;
  const known = Boolean(attempt);
  if (!attempt) attempts.push(attempt = { host: machine, checkout, client: client ?? null, first: now, last: now });
  const renamed = Boolean(client && attempt.client !== client);
  if (renamed) attempt.client = client;
  const rev = task?.rev ?? 0;
  // A record from before checkouts kept their version: the checkout that wrote it last is in sync.
  if (known && task.rev === undefined && task.writer === `${machine}:${checkout}`) attempt.rev = rev;
  const current = task ? setKey(task.files, task.skipped) : null;
  const legacy = known && !attempt.log;
  // Older saves recorded the revision's timestamp on its writer, but omitted per-checkout skipped paths.
  const legacyWriter = legacy && attempt.rev === rev && attempt.last === task.updated;
  const previouslySkipped = legacyWriter ? task.skipped : attempt.skipped;
  // A restored checkout never received these files. Its save cannot say they were removed.
  const inherited = force ? [] : (task?.skipped ?? []).filter((rel) =>
    !Object.hasOwn(files, rel) && !previouslySkipped?.includes(rel));
  const skipped = [...new Set([...localSkipped, ...inherited])];
  const incoming = setKey(files, skipped);
  const behind = attempt.held === held || (legacy && attempt.rev !== rev && attempt.held === setKey(files) &&
    localSkipped.every((rel) => task.skipped?.includes(rel) || Object.hasOwn(task.files, rel)));
  // Behind: nothing changed here since this checkout last synced, so a newer version stays.
  if (task && !force && current !== incoming && behind && !legacyWriter) {
    if (renamed) writeTask(id, { ...task, attempts });
    return 'unchanged';
  }
  const dir = join(taskDir(id), 'blobs');
  for (const [rel, hash] of Object.entries(files)) {
    const blob = join(dir, hash);
    if (lstatSync(blob, { throwIfNoEntry: false })) continue;
    const data = rel === name ? Buffer.from(text) : readFileSync(join(folderPath, rel));
    if (sha(data) !== hash) throw new Refusal('The run files changed during save. Save them again.');
    writeAtomic(blob, data);
  }
  const conflicts = task?.conflicts ?? [];
  if (task && !force && current !== incoming && attempt.rev !== rev) {
    // Both this copy and the stored one changed since this checkout last synced.
    if (!conflicts.some((conflict) => setKey(conflict.files, conflict.skipped) === incoming)) {
      conflicts.push({ at: now, host: machine, checkout, files, skipped });
      writeTask(id, { ...task, attempts, conflicts });
    } else if (!known || renamed) {
      writeTask(id, { ...task, attempts });
    }
    return 'conflict';
  }
  // Taking this copy on purpose keeps the version it replaces aside.
  if (task && force && current !== incoming && attempt.rev !== rev && !conflicts.some((c) => setKey(c.files, c.skipped) === current)) {
    conflicts.push({ at: now, host: null, checkout: null, files: task.files, skipped: task.skipped });
  }
  const inbox = status === 'done' ? header(lines, 'Inbox') : undefined;
  const inboxKey = inbox === undefined ? undefined : sha(inbox);
  const inboxStatus = inboxKey && inboxState(inbox);
  const drainedInbox = inboxStatus === 'drained' || (inboxStatus === 'missing' && current === incoming && task?.drainedInbox === inboxKey)
    ? inboxKey : undefined;
  const changed = !task || current !== incoming || task.status !== status || task.branch !== branch || task.folder !== folder;
  if (!changed && attempt.rev === rev && attempt.held === held && attempt.log === log &&
      task.drainedInbox === drainedInbox && !renamed) return 'unchanged';
  attempt.last = now;
  attempt.rev = changed ? rev + 1 : rev;
  attempt.held = held;
  attempt.log = log;
  attempt.skipped = localSkipped.length ? localSkipped : undefined;
  writeTask(id, {
    id, repo, branch, folder, lane: header(lines, 'Lane') ?? null, status, state,
    goal: section(lines, 'Requests')[0]?.replace(/^- \[[ x]\] /, '').slice(0, 200) ?? null,
    created: task?.created ?? now, updated: changed ? now : task.updated, rev: attempt.rev,
    files, skipped, attempts, conflicts, drainedInbox,
  });
  return changed ? 'saved' : 'unchanged';
}

// Merge this checkout's .oner/requests.md into the repository's stored copy by line: a line
// this checkout added since it last synced is added, one it removed is removed, and a
// checkout that never held the file removes nothing.
function syncAsks(root, repo, { pull = false } = {}) {
  const file = join(repoDir(repo), 'requests.md');
  const seenFile = join(repoDir(repo), 'requests.seen.json');
  const local = join(projectState(root), 'requests.md');
  const writer = writerOf(root);
  const lines = (text) => (text ?? '').split('\n').map((line) => line.trimEnd()).filter(Boolean);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const stored = readText(file);
    const seenRaw = readText(seenFile);
    const seen = seenRaw ? JSON.parse(seenRaw) : {};
    let mine = readText(local);
    let next = stored;
    if (pull && mine === null && stored !== null && !(writer in seen)) {
      try {
        writeAtomic(local, stored, { exclusive: true });
        mine = stored;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        continue;
      }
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
    // Apply the idempotent line changes before recording them as seen.
    const changes = [];
    if (stored !== null || next !== null) changes.push({ file, raw: stored, next });
    changes.push({ file: seenFile, raw: seenRaw, next: `${JSON.stringify({ ...seen, [writer]: mine }, null, 2)}\n` });
    if (!commit(changes, [join(repoDir(repo), '.lock')])) continue;
    return;
  }
  throw new Error('The stored requests kept changing under this save.');
}

// Materialize a saved run in this project's private state when it has no live copy.
export function restore(root, task) {
  const result = lockedTask(task.id, 'restore', { root, task }, [join(projectState(root), '.runs.lock')]);
  syncAsks(root, task.repo, { pull: true });
  return result;
}

function restoreTask(id, { root, task }) {
  const stored = readTask(id).task;
  if (!stored) throw new Refusal(`No task ${id} in the local workspace.`);
  const dir = join(taskDir(id), 'blobs');
  const blobPath = (hash) => join(dir, hash);
  // A reader may have selected an older snapshot before a confirmed cleanup removed it.
  if (Object.values(task.files).some((hash) => !lstatSync(blobPath(hash), { throwIfNoEntry: false }))) task = stored;
  const oner = projectState(root, { create: true });
  const blob = (hash) => readFileSync(blobPath(hash));
  const names = readdirSync(oner).filter((name) => !name.startsWith('.'));
  for (const name of names) {
    const path = join(oner, name, 'oneshot.md');
    const text = readText(path);
    if (text !== null && taskId(text, task.repo, name) === task.id) return { path, restored: false };
  }
  let folder = task.folder;
  let text = blob(task.files['oneshot.md']).toString('utf8');
  if (lstatSync(join(oner, folder), { throwIfNoEntry: false })) {
    const numbers = readdirSync(oner).map((name) => /^(\d{3})-/.exec(name)?.[1]).filter(Boolean).map(Number);
    folder = `${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}-${task.folder.replace(/^\d{3}-/, '')}`;
  }
  if (!header(text.split('\n'), 'Task') && folder !== task.folder) {
    text = text.replace(/^(Lane\. .*)$/m, `$1\nTask. ${task.id}`);
  }
  const staging = join(oner, `.restore-${randomUUID()}`);
  try {
    for (const [rel, hash] of Object.entries(task.files)) {
      const target = join(staging, ...rel.split('/'));
      if (!target.startsWith(staging + sep)) continue;
      writeAtomic(target, rel === 'oneshot.md' ? text : blob(hash));
    }
    renameSync(staging, join(oner, folder));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  // The restored copy is in sync with the version it came from, so it is not taken for behind.
  const written = Object.fromEntries(Object.entries(task.files).map(([rel, hash]) =>
    [rel, rel === 'oneshot.md' ? sha(text) : hash]));
  const checkout = projectRoot(root);
  const now = new Date().toISOString();
  const attempts = (stored.attempts ?? []).filter((a) => !(a.host === hostname() && a.checkout === checkout));
  const before = stored.attempts?.find((a) => a.host === hostname() && a.checkout === checkout);
  const path = join(oner, folder, 'oneshot.md');
  attempts.push({ host: hostname(), checkout, client: before?.client ?? null, first: before?.first ?? now, last: now,
    rev: task.rev ?? 0, held: setKey(written), log: path });
  writeTask(id, { ...stored, attempts });
  return { path, restored: true };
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
  const runText = (t) => t.files['oneshot.md'] ? readText(join(taskDir(t.id), 'blobs', t.files['oneshot.md'])) : '';
  let text = runText(task);
  if (text === null) {
    task = find(task.id);
    text = runText(task);
    if (text === null) throw new Refusal(`The stored run log for ${task.id} is missing.`);
  }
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
  const { task } = ID.test(id) ? readTask(id) : { task: null };
  if (!task) throw new Refusal(`No task ${id} in the local workspace (${store()}).`);
  return task;
}

function cleanupPlan(id) {
  const blobs = join(taskDir(id), 'blobs');
  const { raw, task } = readTask(id);
  const refuse = (reason) => { throw new Refusal(`Cannot clean up task ${id}: ${reason}.`); };
  if (task?.id !== id || task.state !== 'archived' || task.status !== 'done') refuse('the run is not completed');
  if (task.conflicts?.length) refuse('the run has conflicts');
  if (!task.attempts?.length || !task.rev || !task.files?.['oneshot.md'] || task.skipped?.length ||
      !lstatSync(blobs, { throwIfNoEntry: false })?.isDirectory()) refuse('the saved run is incomplete');
  const kept = new Set(Object.values(task.files));
  if ([...kept].some((hash) => !HASH.test(hash) || !lstatSync(join(blobs, hash), { throwIfNoEntry: false })?.isFile())) {
    refuse('the saved run is incomplete');
  }
  const text = readFileSync(join(blobs, task.files['oneshot.md']), 'utf8');
  const lines = text.split('\n');
  const sections = ['Lane', 'Requests'];
  if (header(lines, 'Status') !== 'done' || sections.some((name) =>
    !lines.some((line) => line.trimEnd() === `## ${name}`) || section(lines, name).some((line) => /^- \[ \](?:\s|$)/.test(line)))) {
    refuse('the saved run has unfinished work');
  }
  if (header(lines, 'Team task') || header(lines, 'Program') || task.lane === 'series' || task.files['program.json']) {
    refuse('the run belongs to a team task or series');
  }
  const inbox = header(lines, 'Inbox');
  if (inbox !== undefined) {
    const state = inboxState(inbox);
    if (state === 'pending' || (state === 'missing' && task.drainedInbox !== sha(inbox))) {
      refuse('the run may have unread requests');
    }
  }
  const held = setKey(task.files);
  for (const attempt of task.attempts) {
    if (attempt.host !== hostname()) refuse('another host may have unsaved work');
    if (!statSync(attempt.checkout, { throwIfNoEntry: false })) continue;
    const relocated = attempt.log && relocatedPath(attempt.log);
    if (relocated !== attempt.log && !lstatSync(attempt.log, { throwIfNoEntry: false }) &&
        task.attempts.some((current) => current.host === attempt.host && current.log === relocated &&
          current.rev === task.rev && current.held === held)) {
      // The retired checkout copy shares the canonical attempt after migration.
      continue;
    }
    if (attempt.rev !== task.rev || attempt.held !== held) refuse('a checkout has not synced the final run');
    if (!attempt.log) refuse(`a checkout has no saved log path. Save its run or restore it with \`workspace.mjs resume --task ${id}\``);
    const paths = new Set([attempt.log, relocatedPath(attempt.log), ...['.oner', '.specs'].map((state) =>
      join(attempt.checkout, state, task.folder, 'oneshot.md'))]);
    for (const path of paths) {
      const local = readText(path);
      if (local === null || (path !== attempt.log && taskId(local, task.repo, task.folder) !== id)) continue;
      const { files, skipped } = snapshot(dirname(path), basename(path), local);
      if (setKey(files) !== held || skipped.length) refuse('a checkout has unsaved files');
    }
  }
  const files = [];
  let bytes = 0;
  for (const name of readdirSync(blobs).sort()) {
    if (!HASH.test(name) || kept.has(name)) continue;
    const stat = lstatSync(join(blobs, name), { bigint: true, throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1n) continue;
    files.push([name, String(stat.ino), String(stat.ctimeNs), String(stat.size)]);
    bytes += Number(stat.size);
  }
  const token = sha(JSON.stringify([id, raw, files]));
  return { names: files.map(([name]) => name), bytes, token };
}

function applyCleanup(id, confirm) {
  const { names, bytes, token } = cleanupPlan(id);
  if (confirm !== token) throw new Refusal('The cleanup preview no longer matches. Preview the run again.');
  for (const name of names) rmSync(join(taskDir(id), 'blobs', name));
  return { count: names.length, bytes };
}

// Save and restore share the cleanup lock so no version can publish or read blobs while it prunes.
export function taskTransaction({ id, operation, input }) {
  try {
    const actions = { save: saveTask, restore: restoreTask, cleanup: applyCleanup };
    process.stdout.write(JSON.stringify(actions[operation](id, input)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = error instanceof Refusal ? 2 : 1;
  }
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
      const result = spawnSync(process.execPath, [fileURLToPath(new URL('./migrate.mjs', import.meta.url)), ...roots],
        { encoding: 'utf8' });
      if (result.stderr) process.stderr.write(result.stderr);
      if (result.status !== 0) throw new Refusal(result.error?.message ?? 'Could not migrate project state.');
      const counts = { saved: 0, unchanged: 0, conflict: 0 };
      let failed = 0;
      const report = (path, error) => {
        failed++;
        process.exitCode = error instanceof Refusal && process.exitCode !== 1 ? 2 : 1;
        console.error(`Could not import ${path}: ${error.message}`);
      };
      for (const root of new Set(roots.filter((path) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory()).map(projectRoot))) {
        const dir = projectState(root);
        if (!lstatSync(dir, { throwIfNoEntry: false })) continue;
        for (const name of readdirSync(dir).filter((value) => !value.startsWith('.'))) {
          const log = join(dir, name, 'oneshot.md');
          try {
            const body = readText(log);
            if (body && header(body.split('\n'), 'Branch')) counts[save(log, { root }).outcome] += 1;
          } catch (error) {
            report(log, error);
          }
        }
        try {
          if (gitq(root, 'rev-parse', '--show-toplevel')) syncAsks(root, repoKey(root));
        } catch (error) {
          report(root, error);
        }
      }
      const guide = result.stdout.startsWith('Verified ') ? result.stdout : '';
      return `${guide}imported ${counts.saved}, unchanged ${counts.unchanged}, conflicts ${counts.conflict}${failed ? `, failed ${failed}` : ''}\n`;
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
        return `${restored ? 'Restored' : 'Already here'}: ${path}\n${summary(task)}\n`;
      }
      if (!root) return hook ? '' : 'Not inside a checkout.\n';
      const branch = gitq(root, 'rev-parse', '--abbrev-ref', 'HEAD');
      const found = resumeBranch(root, branch);
      if (found?.restored) return `Restored this branch's run from local history into ${found.path}.\n${summary(found.task)}\n`;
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
      const root = all ? null : checkoutRoot();
      if (!all && !root) return 'No repository here. Use `workspace.mjs list --all` for all local runs.\n';
      const repo = root ? repoKey(root) : null;
      const branch = root ? gitq(root, 'rev-parse', '--abbrev-ref', 'HEAD') : null;
      const rows = tasks().filter((t) => all || (t.state === 'open' && t.repo === repo && t.branch === branch)).sort(byUpdated);
      if (!rows.length) return 'No tasks.\n';
      return rows.map((t) => `${t.id}  ${t.state === 'open' ? t.status : 'archived'}  ${t.branch}  ${t.updated}  ${clip(t.goal ?? '', 80)}${all ? `  ${t.repo}` : ''}`).join('\n') + '\n';
    }
    case 'show': {
      const [id] = args;
      if (!id) throw new Refusal('Usage: workspace.mjs show <id>');
      return `${summary(find(id))}\n`;
    }
    case 'cleanup': {
      const confirm = flag('--confirm');
      const [id] = args;
      if (args.length !== 1 || !ID.test(id) || (confirm !== undefined && !HASH.test(confirm))) {
        throw new Refusal('Usage: workspace.mjs cleanup <id> [--confirm <preview-token>]');
      }
      if (!lstatSync(taskDir(id), { throwIfNoEntry: false })?.isDirectory()) {
        throw new Refusal(`No task ${id} in the local workspace.`);
      }
      if (confirm === undefined) {
        const preview = cleanupPlan(id);
        if (!preview.names.length) return `Task ${id} has no superseded files to remove.\n`;
        return `Task ${id}: ${preview.names.length} superseded files (${preview.bytes} bytes). The final snapshot stays.\n` +
          'Use the current Oner version in every client that accesses this workspace before confirming.\n' +
          `To remove these files: workspace.mjs cleanup ${id} --confirm ${preview.token}\n`;
      }
      const { count, bytes } = lockedTask(id, 'cleanup', confirm);
      return `Removed ${count} superseded files (${bytes} bytes) from task ${id}.\n`;
    }
    default: {
      const root = checkoutRoot();
      const out = teamCommand(store(), command, args, { repo: root ? teamRepoKey(root) : null, normalize: normalizeRemote, root });
      if (out !== null) return out;
      throw new Refusal('Usage: workspace.mjs <save|import|resume|list|show|cleanup|where|connect|access|context|sync|project|rule|rules|task> [arguments]');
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
