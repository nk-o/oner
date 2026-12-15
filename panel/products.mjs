import { constants, lstatSync, readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { buckets, isDocument, kinds, statuses } from '../ui/product-model.mjs';
import { workspaceRoot } from './workspace.mjs';

const folder = () => join(workspaceRoot(), 'products');
const pilot = 'visual-portfolio';
const present = value => typeof value === 'string' && value.trim().length > 0;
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
  if (raw === null) return [];
  const data = JSON.parse(raw);
  if (data.version !== 1 || data.project?.id !== pilot || !Array.isArray(data.items)) throw new Error();
  const items = new Map();
  for (const item of data.items) {
    if (!present(item.uuid) || !present(item.id) || !present(item.title) || !present(item.status) ||
        !kinds.includes(item.kind) || !Object.hasOwn(buckets, item.bucket) || typeof item.description !== 'string' ||
        ![item.creator, item.assignee, item.plan].every(v => v == null || typeof v === 'string') ||
        ![item.labels, item.related].every(v => v == null || Array.isArray(v) && v.every(present)) ||
        !Array.isArray(item.comments) || !item.comments.every(c => typeof c?.body === 'string') ||
        !Array.isArray(item.attachments) || !item.attachments.every(a => present(a?.url))) throw new Error();
    const comments = item.comments.map(c => ({ ...c, author: present(c.author) ? c.author : 'Unknown' }));
    items.set(item.uuid, { ...item, project: pilot, comments });
  }
  return [...items.values()];
}

const fields = {
  title: present,
  description: value => typeof value === 'string',
  kind: value => kinds.includes(value),
  bucket: value => Object.hasOwn(buckets, value),
  status: value => statuses.includes(value),
  assignee: value => value === null || present(value),
  executor: value => value === null || present(value),
  plan: value => value === null || present(value),
};

function apply(body, items, local, projects) {
  const { action, uuid, project, title, kind } = body;
  const item = items.find(row => row.uuid === uuid);
  const updatedAt = new Date().toISOString();
  if (action === 'create' && requestId(uuid) && present(title) && kinds.includes(kind) && projects.some(p => p.id === project)) {
    if (item) return item.project === project && item.title === title && item.kind === kind ? { uuid } : conflict;
    local.items.push({
      uuid, project, id: 'ON-' + (local.items.length + 1), title, kind, description: '',
      bucket: isDocument(kind) ? 'library' : 'work', status: 'To do', creator: 'Me',
      assignee: null, executor: null, plan: null, comments: [], createdAt: updatedAt, updatedAt,
    });
    return { uuid };
  }
  if (!item) return { status: 404, error: 'Item unavailable. Reload the page.' };
  let edit = local.edits.find(row => row.uuid === uuid);
  if (!edit) {
    edit = { uuid, comments: [] };
    local.edits.push(edit);
  }
  if (action === 'comment' && requestId(body.id) && present(body.text)) {
    const saved = edit.comments.find(c => c.id === body.id);
    if (saved) return saved.body === body.text ? { uuid } : conflict;
    edit.comments.push({ id: body.id, author: 'Me', body: body.text, createdAt: updatedAt });
  } else if (action === 'edit' && body.changes && body.before && Object.keys(body.changes).length) {
    for (const [key, value] of Object.entries(body.changes)) {
      if (!Object.hasOwn(fields, key) || !fields[key](value)) return { status: 400, error: 'Invalid field.' };
      if (value === item[key]) continue;
      if ((item[key] ?? null) !== body.before[key]) return conflict;
      edit[key] = value;
    }
  } else {
    return { status: 400, error: 'Check the title or comment and try again.' };
  }
  edit.updatedAt = updatedAt;
  return { uuid };
}

export function products(body) {
  const root = folder();
  const file = join(root, 'local.json');
  const raw = read(file);
  const local = raw === null ? { version: 1, items: [], edits: [] } : JSON.parse(raw);
  if (local.version !== 1) throw new Error();
  const projects = [{ id: 'personal', name: 'Personal' }, { id: pilot, name: 'Visual Portfolio' }];
  const edits = new Map(local.edits.map(edit => [edit.uuid, edit]));
  let source = [], warning;
  try {
    source = imported(root);
  } catch {
    warning = 'Could not load the Visual Portfolio file. Check the import and reload.';
  }
  const items = [...source, ...local.items].map(item => {
    const edit = edits.get(item.uuid);
    if (!edit) return item;
    const updatedAt = Date.parse(item.updatedAt) > Date.parse(edit.updatedAt) ? item.updatedAt : edit.updatedAt;
    return { ...item, ...edit, updatedAt, statusType: edit.status ? null : item.statusType,
      comments: [...item.comments, ...edit.comments] };
  });
  if (!body) return { projects, items, warning };
  const result = apply(body, items, local, projects);
  if (result.error) return result;
  return commit([{ file, raw, next: JSON.stringify(local) }], [file + '.lock']) ? result : conflict;
}

const types = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

export async function media(name, range, res) {
  const ext = /^[a-f0-9]{64}\.([a-z0-9]+)$/.exec(name)?.[1];
  if (!Object.hasOwn(types, ext)) return false;
  const root = folder();
  const dir = join(root, pilot + '-media');
  if (!lstatSync(root).isDirectory() || !lstatSync(dir).isDirectory()) return false;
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
