import { constants, lstatSync, readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { buckets, isDocument, isMedia, kinds, statuses } from '../ui/product-model.mjs';
import { pilot, present, productCatalog, trackedProductFile } from './product-catalog.mjs';
import { workspaceRoot } from './workspace.mjs';

const folder = () => join(workspaceRoot(), 'products');
const requestId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const conflict = { status: 409, error: 'Changed in another tab. Copy your draft and reload to compare.' };

function read(path) {
  try {
    return readFileSync(path, { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function imported(root) {
  const raw = read(join(root, pilot + '.json'));
  if (raw === null) return { items: [] };
  const data = JSON.parse(raw);
  if (data.version !== 1 || data.project?.id !== pilot || !Array.isArray(data.items)) throw new Error();
  return { project: data.project, items: records(data.items, pilot) };
}

function records(rows, project) {
  const items = new Map();
  for (const item of rows) {
    if (!present(item.uuid) || !present(item.id) || !present(item.title) || !present(item.status) ||
        !kinds.includes(item.kind) || !Object.hasOwn(buckets, item.bucket) || typeof item.description !== 'string' ||
        ![item.creator, item.assignee, item.plan].every(v => v == null || typeof v === 'string') ||
        ![item.labels, item.related, item.relatedProjects].every(v => v == null || Array.isArray(v) && v.every(present)) ||
        !Array.isArray(item.comments) || !item.comments.every(c => typeof c?.body === 'string') ||
        !Array.isArray(item.attachments) || !item.attachments.every(a => present(a?.url) || isMedia(a?.localFile))) throw new Error();
    const comments = item.comments.map(c => ({ ...c, author: present(c.author) ? c.author : 'Unknown' }));
    items.set(item.uuid, { ...item, project, comments });
  }
  return [...items.values()];
}

function catalogItems(root, defaultProjects, warnings) {
  const items = [];
  if (!root || !defaultProjects.size) return items;
  const raw = read(join(root, 'catalog.json'));
  if (raw === null) return items;
  const catalog = JSON.parse(raw);
  if (catalog.version !== 1 || !Array.isArray(catalog.projects)) throw new Error();
  for (const entry of catalog.projects) {
    const project = defaultProjects.get(entry?.id);
    if (!project) continue;
    try {
      if (!Array.isArray(entry.items)) throw new Error();
      for (const item of records(entry.items, project)) {
        items.push(item);
      }
    } catch {
      warnings.push('Could not read one project in the local catalog.');
    }
  }
  return items;
}

function readRoster(root) {
  const raw = read(join(root, 'roster.json'));
  if (raw === null) return null;
  const roster = JSON.parse(raw);
  if (roster?.version !== 1 || !present(roster.me) || !Array.isArray(roster.people) || !roster.people.every(present)) throw new Error();
  const me = roster.me.trim();
  return { me, people: [...new Set([...roster.people.map(name => name.trim()), me])] };
}

const fields = {
  project: present,
  title: present,
  description: value => typeof value === 'string',
  kind: value => kinds.includes(value),
  bucket: value => Object.hasOwn(buckets, value),
  status: value => statuses.includes(value),
  assignee: value => value === null || present(value),
  executor: value => value === null || present(value),
  plan: value => value === null || present(value),
};

function apply(body, items, local, available, resolveProject, roster) {
  const { action, uuid, project, title, kind, description = '' } = body;
  const item = items.find(row => row.uuid === uuid);
  const updatedAt = new Date().toISOString();
  if (action === 'create' && requestId(uuid) && present(title) && typeof description === 'string' && kinds.includes(kind) && available.has(project)) {
    if (item) {
      const original = local.items.find(row => row.uuid === uuid);
      return original && resolveProject(original.project) === project && original.title === title && original.kind === kind && original.description === description ? { uuid } : conflict;
    }
    local.items.push({
      uuid, project, id: 'ON-' + (local.items.length + 1), title, kind, description,
      bucket: isDocument(kind) ? 'library' : 'work', status: 'To do', creator: roster?.me ?? 'Me',
      assignee: null, executor: null, plan: null, comments: [], createdAt: updatedAt, updatedAt,
    });
    return { uuid };
  }
  if (!item) return { status: 404, error: 'Item unavailable. Reload the page.' };
  let edit = local.edits.find(row => row.uuid === uuid);
  const patch = {};
  if (action === 'comment' && requestId(body.id) && present(body.text)) {
    const comments = edit?.comments ?? [];
    const saved = comments.find(c => c.id === body.id);
    if (saved) return saved.body === body.text ? { uuid } : conflict;
    patch.comments = [...comments, { id: body.id, author: roster?.me ?? 'Me', body: body.text, createdAt: updatedAt }];
  } else if (action === 'edit' && body.changes && body.before && Object.keys(body.changes).length) {
    for (const [key, value] of Object.entries(body.changes)) {
      if (!Object.hasOwn(fields, key) || !fields[key](value) || (key === 'project' && !available.has(value))) {
        return { status: 400, error: 'Invalid field.' };
      }
      if (value === item[key]) continue;
      if (key === 'assignee' && value !== null && roster && !roster.people.includes(value)) {
        return { status: 400, error: 'Choose an assignee from People.' };
      }
      const before = key === 'project' ? resolveProject(body.before[key]) : body.before[key];
      if ((item[key] ?? null) !== before) return conflict;
      patch[key] = value;
    }
  } else {
    return { status: 400, error: 'Check the title or comment and try again.' };
  }
  if (!Object.keys(patch).length) return { uuid };
  if (!edit) {
    edit = { uuid, comments: [] };
    local.edits.push(edit);
  }
  Object.assign(edit, patch, { updatedAt });
  return { uuid };
}

export function products(body, activity) {
  const workspace = workspaceRoot();
  const root = join(workspace, 'products');
  const file = join(root, 'local.json');
  const raw = read(file);
  const local = raw === null ? { version: 1, items: [], edits: [] } : JSON.parse(raw);
  if (local.version !== 1) throw new Error();
  const edits = new Map(local.edits.map(edit => [edit.uuid, edit]));
  const warnings = [];
  let source = { items: [] }, roster;
  try {
    source = imported(root);
  } catch {
    warnings.push('Could not load the Visual Portfolio file. Check the import and reload.');
  }
  try {
    roster = readRoster(root);
  } catch {
    warnings.push('Could not load the People roster. Check the file and reload.');
  }
  const { projects, defaultProjects, projectAliases, pilotProject, incomplete, shared } =
    productCatalog(workspace, source.project, !body && activity);
  if (shared === false) warnings.push('The shared catalog is unavailable. Try again after workspace sync finishes.');
  if (incomplete) warnings.push('Could not load every team workspace. Check the connections and reload.');
  const importedItems = new Map();
  const add = rows => {
    for (const item of rows) {
      if (importedItems.has(item.uuid)) continue;
      if (item.relatedProjects) item.relatedProjects = item.relatedProjects.map(key => defaultProjects.get(key)).filter(Boolean);
      importedItems.set(item.uuid, item);
    }
  };
  try {
    add(catalogItems(shared, defaultProjects, warnings));
  } catch {
    warnings.push('Could not load the shared catalog. Check the import and reload.');
  }
  add(source.items);
  try {
    add(catalogItems(root, defaultProjects, warnings));
  } catch {
    warnings.push('Could not load the local catalog. Check the import and reload.');
  }
  const available = new Set(projects.map(p => p.id));
  const resolveProject = id => id === pilot ? pilotProject : projectAliases.get(id) ?? id;
  const sameSource = (stored, current) => {
    if (!stored || resolveProject(stored) === resolveProject(current)) return true;
    if (!current) return false;
    return stored.startsWith('team:') && current.startsWith('team:') && stored.split(':')[1] === current.split(':')[1];
  };
  const merge = item => {
    const stored = edits.get(item.uuid);
    const edit = sameSource(stored?.sourceProject, item.project) ? stored : null;
    const originalProject = resolveProject(item.project);
    const project = resolveProject(edit?.project);
    const filedUnder = available.has(project) ? project : available.has(originalProject) ? originalProject : 'personal';
    if (!edit) return { ...item, project: filedUnder };
    const updatedAt = Date.parse(item.updatedAt) > Date.parse(edit.updatedAt) ? item.updatedAt : edit.updatedAt;
    const { sourceProject, ...changes } = edit;
    return { ...item, ...changes, project: filedUnder, updatedAt, statusType: edit.status ? null : item.statusType,
      comments: [...item.comments, ...edit.comments] };
  };
  const items = [...importedItems.values(), ...local.items].map(merge);
  if (!body) return { projects, pilotProject, projectAliases: Object.fromEntries(projectAliases), people: roster?.people ?? [], me: roster?.me ?? 'Me', items, warning: warnings.join(' ') || undefined };
  const importedProject = importedItems.get(body.uuid)?.project;
  const previous = edits.get(body.uuid);
  if (importedProject && !sameSource(previous?.sourceProject, importedProject)) return conflict;
  if (body.action === 'create') body = { ...body, project: resolveProject(body.project) };
  if (body.action === 'edit' && body.changes?.project) {
    body = { ...body, changes: { ...body.changes, project: resolveProject(body.changes.project) } };
  }
  const result = apply(body, items, local, available, resolveProject, roster);
  if (result.error) return result;
  if (importedProject) {
    const edit = local.edits.find(row => row.uuid === body.uuid);
    if (edit) edit.sourceProject = importedProject === pilotProject && source.items.some(i => i.uuid === body.uuid)
      ? pilot : importedProject;
  }
  return commit([{ file, raw, next: JSON.stringify(local) }], [file + '.lock']) ? result : conflict;
}

const types = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

export async function media(name, range, res) {
  if (!isMedia(name)) return false;
  const ext = name.split('.')[1];
  const root = folder();
  let dir = join(root, pilot + '-media');
  const directory = path => lstatSync(path, { throwIfNoEntry: false })?.isDirectory();
  if (!directory(root) || !directory(dir) || !lstatSync(join(dir, name), { throwIfNoEntry: false })?.isFile()) {
    const { defaultProjects, shared } = productCatalog(workspaceRoot());
    if (!shared) return false;
    dir = join(shared, 'media');
    if (!directory(dir) || !trackedProductFile(shared, 'media/' + name)) return false;
    const records = catalogItems(shared, defaultProjects, []);
    if (!records.some(item => item.attachments.some(a => a.localFile === name))) return false;
  }
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size) return false;
    const { size } = stat;
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
      return true;
    }
    res.writeHead(match ? 206 : 200, {
      'Content-Type': types[ext], 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
      ...(match && { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size }),
    });
    await pipeline(file.createReadStream({ start, end }), res);
    return true;
  } finally {
    await file.close();
  }
}
