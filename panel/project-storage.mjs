import { createHash } from 'node:crypto';
import { constants, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commit } from './lock.mjs';
import { isMedia, kinds } from '../ui/project-model.mjs';
import { isStoredBucket } from './project-archive.mjs';

export const pilot = 'visual-portfolio';
export const present = value => typeof value === 'string' && value.trim().length > 0;
const emptyChanges = () => ({ version: 1, items: [], edits: [], archive: {} });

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

export function readChanges(folder) {
  const raw = read(join(folder, 'local.json'));
  if (raw === null) return { raw, changes: emptyChanges() };
  const changes = JSON.parse(raw);
  if (changes.version !== 1 || !Array.isArray(changes.items) || !Array.isArray(changes.edits)) throw new Error('Invalid work changes.');
  changes.archive ??= {};
  return { raw, changes };
}

// `also` are changes to other files, saved together with the records or not at all.
export function saveLocal(folder, raw, changes, also = []) {
  const all = [...also, { file: join(folder, 'local.json'), raw, next: JSON.stringify(changes) }];
  return commit(all, all.map(({ file }) => file + '.lock'));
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

export function catalogItems(root, warnings) {
  const items = [];
  const raw = read(join(root, 'catalog.json'));
  if (raw === null) return items;
  const catalog = JSON.parse(raw);
  if (catalog.version !== 1 || !Array.isArray(catalog.projects)) throw new Error();
  for (const entry of catalog.projects) {
    try {
      if (!Array.isArray(entry.items)) throw new Error();
      for (const item of records(entry.items, 'personal')) {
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
