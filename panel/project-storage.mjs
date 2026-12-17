import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { isMedia, kinds } from '../ui/project-model.mjs';
import { isStoredBucket } from './project-archive.mjs';

export const pilot = 'visual-portfolio';
export const present = value => typeof value === 'string' && value.trim().length > 0;
export const hasLegacyWork = root => Boolean(lstatSync(join(root, 'products'), { throwIfNoEntry: false }));
export const emptyChanges = () => ({ version: 1, items: [], edits: [], archive: {} });

export function submissionDigest(body) {
  const canonical = JSON.stringify(body, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(canonical).digest('hex');
}

export function workFolder(root) {
  const projects = join(root, 'projects');
  const folder = join(projects, 'work');
  for (const dir of [projects, folder]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error('Expected a work directory.');
  }
  return folder;
}

export function trackedFile(folder, path) {
  const entry = execFileSync('git', ['--no-optional-locks', 'ls-tree', 'HEAD', '--', path], {
    cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
  return /^100(?:644|755) blob /.test(entry);
}

function gitWork(repo, ...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: Infinity,
  });
}

function workBlob(repo, head, file) {
  const entry = gitWork(repo, 'ls-tree', head, '--', 'projects/work/' + file);
  if (!entry) return null;
  const match = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry);
  if (!match) throw new Error('Expected a regular tracked work file.');
  return match[1];
}

export function readWork(repo, head) {
  return file => {
    const blob = workBlob(repo, head, file);
    return blob === null ? null : gitWork(repo, 'cat-file', 'blob', blob);
  };
}

export function workImage(repo, head, file) {
  const blob = workBlob(repo, head, file);
  if (blob) return execFileSync('git', ['cat-file', 'blob', blob], { cwd: repo, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'ignore'] });
}

export function workMedia(repo, head, file) {
  const blob = workBlob(repo, head, 'media/' + file);
  if (!blob) return null;
  return {
    size: Number(gitWork(repo, 'cat-file', '-s', blob)),
    async *stream(start, end) {
      const child = spawn('git', ['cat-file', 'blob', blob], { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'] });
      child.once('error', error => child.stdout.destroy(error));
      try {
        let offset = 0;
        for await (const chunk of child.stdout) {
          if (offset + chunk.length > start) yield chunk.subarray(Math.max(0, start - offset), end - offset + 1);
          offset += chunk.length;
          if (offset > end) break;
        }
      } finally {
        child.kill();
      }
    },
  };
}

export function readChanges(folder, tracked = false, snapshot) {
  const raw = snapshot ? snapshot('changes.json') : read(join(folder, tracked ? 'changes.json' : 'local.json'));
  if (raw === null) return { raw, changes: emptyChanges() };
  if (tracked && !snapshot && !trackedFile(folder, 'changes.json')) throw new Error('Unconfirmed team changes.');
  const changes = JSON.parse(raw);
  if (changes.version !== 1 || !Array.isArray(changes.items) || !Array.isArray(changes.edits)) throw new Error('Invalid work changes.');
  changes.archive ??= {};
  return { raw, changes };
}

export function saveLocal(folder, raw, changes) {
  const file = join(folder, 'local.json');
  return commit([{ file, raw, next: JSON.stringify(changes) }], [file + '.lock']);
}

export function read(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile()) throw new Error('Expected a regular work file.');
    return readFileSync(path, { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function imported(root) {
  const raw = read(join(root, pilot + '.json'));
  if (raw === null) return { items: [] };
  const data = JSON.parse(raw);
  if (data.version !== 1 || data.project?.id !== pilot || !Array.isArray(data.items)) throw new Error();
  return { project: data.project, items: records(data.items, pilot) };
}

export function records(rows, project) {
  const items = new Map();
  for (const item of rows) {
    if (!present(item.uuid) || !present(item.id) || !present(item.title) || !present(item.status) ||
        !kinds.includes(item.kind) || !isStoredBucket(item.bucket) || typeof item.description !== 'string' ||
        ![item.creator, item.assignee, item.plan].every(v => v == null || typeof v === 'string') ||
        ![item.labels, item.related, item.relatedProjects].every(v => v == null || Array.isArray(v) && v.every(present)) ||
        !Array.isArray(item.comments) || !item.comments.every(c => typeof c?.body === 'string') ||
        !Array.isArray(item.attachments) || !item.attachments.every(a => present(a?.url) || isMedia(a?.localFile))) throw new Error();
    const comments = item.comments.map(c => ({ ...c, author: present(c.author) ? c.author : 'Unknown' }));
    items.set(item.uuid, { ...item, project, comments });
  }
  return [...items.values()];
}

export function catalogItems(root, ids, warnings, tracked = false, snapshot) {
  const items = [];
  if (ids && !ids.size) return items;
  const raw = snapshot ? snapshot('catalog.json') : read(join(root, 'catalog.json'));
  if (raw === null) return items;
  if (tracked && !snapshot && !trackedFile(root, 'catalog.json')) throw new Error();
  const catalog = JSON.parse(raw);
  if (catalog.version !== 1 || !Array.isArray(catalog.projects)) throw new Error();
  for (const entry of catalog.projects) {
    const project = ids ? ids.get(entry?.id) : 'personal';
    if (!project) continue;
    try {
      if (!Array.isArray(entry.items)) throw new Error();
      for (const item of records(entry.items, project)) {
        items.push(item);
      }
    } catch {
      warnings.push('Could not read one project in the catalog.');
    }
  }
  return items;
}

export function readRoster(root) {
  const raw = read(join(root, 'roster.json'));
  if (raw === null) return null;
  const roster = JSON.parse(raw);
  if (roster?.version !== 1 || !present(roster.me) || !Array.isArray(roster.people) || !roster.people.every(present)) throw new Error();
  const me = roster.me.trim();
  return { me, people: [...new Set([...roster.people.map(name => name.trim()), me])] };
}
