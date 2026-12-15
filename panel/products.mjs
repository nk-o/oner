import { constants, lstatSync, readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { buckets, isDocument, isMedia, kinds, statuses } from '../ui/product-model.mjs';
import { pilot, present, productCatalog, trackedProductFile } from './product-catalog.mjs';
import { createTeam, teamDir, TeamRefusal } from '../skills/oneshot/team.mjs';
import { confirmed, projectKeys, revision, workspaceRoot } from './workspace.mjs';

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
  bucket: value => typeof value === 'string' && Object.hasOwn(buckets, value),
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
      const matches = original && (!roster?.shared || original.creator === roster.me) &&
        resolveProject(original.project) === project && original.title === title && original.kind === kind && original.description === description;
      return matches ? { uuid } : conflict;
    }
    local.items.push({
      uuid, project, id: 'ON-' + (roster?.shared ? uuid.slice(0, 8).toUpperCase() : local.items.length + 1),
      title, kind, description,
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
    if (saved) return saved.body === body.text && (!roster?.shared || saved.author === roster.me) ? { uuid } : conflict;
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
  if (roster?.shared) edit.updatedBy = roster.me;
  return { uuid };
}

function sharedWork(folder, ids, imported) {
  const raw = read(join(folder, 'changes.json'));
  const changes = raw === null ? { version: 1, items: [], edits: [] } : JSON.parse(raw);
  if (changes.version !== 1 || !Array.isArray(changes.items) || !Array.isArray(changes.edits) ||
      (raw !== null && !trackedProductFile(folder, 'changes.json'))) throw new Error();
  for (const item of changes.items) {
    if (!requestId(item.uuid) || !present(item.project) || !present(item.creator)) throw new Error();
    records([{ attachments: [], ...item }], item.project);
  }
  for (const edit of changes.edits) {
    if (!present(edit.uuid) || !Array.isArray(edit.comments) ||
        edit.comments.some(c => !requestId(c.id) || !present(c.author) || !present(c.body))) throw new Error();
    for (const [key, value] of Object.entries(edit)) {
      if (['uuid', 'comments', 'updatedBy', 'updatedAt'].includes(key)) continue;
      if (!Object.hasOwn(fields, key) || !fields[key](value)) throw new Error();
    }
  }
  const edits = new Map(changes.edits.map(edit => [edit.uuid, edit]));
  if (edits.size !== changes.edits.length) throw new Error();
  const created = changes.items.filter(item => ids.has(item.project)).map(item => ({ ...item, project: ids.get(item.project) }));
  const items = [...imported, ...created].flatMap(item => {
    const edit = edits.get(item.uuid);
    if (!edit) return [item];
    const project = edit.project ? ids.get(edit.project) : item.project;
    if (!project) return [];
    return [{ ...item, ...edit, project, statusType: edit.status ? null : item.statusType,
      comments: [...item.comments, ...edit.comments] }];
  });
  const people = new Set(created.map(i => i.creator));
  for (const item of items) {
    const edit = edits.get(item.uuid);
    if (!edit) continue;
    for (const name of [edit.updatedBy, edit.assignee, ...edit.comments.map(c => c.author)]) {
      if (present(name)) people.add(name);
    }
  }
  return { changes, items, people };
}

const writerFile = (root, version) => join(root, 'writer-' + version + '.json');
function identity(root, version, roster, team) {
  if (roster?.me && roster.me !== 'Me' && !/[\r\n]/.test(roster.me)) {
    try {
      team.checkProductText('Your name', roster.me, 80);
      return roster.me;
    } catch (error) {
      if (!(error instanceof TeamRefusal)) throw error;
    }
  }
  const raw = read(writerFile(root, version));
  return raw && JSON.parse(raw).name;
}

const unavailable = { status: 503, error: 'Could not confirm the team update. Check your connection and retry.' };
const changed = { status: 409, error: 'Workspace or access changed. Check the project and reload before sharing.' };

function share(workspace, root, body, roster) {
  const connection = createTeam(workspace, null, 'default');
  const config = connection.config();
  if (config?.mode !== 'team' || revision('default', config) !== body.team) return changed;
  const dir = teamDir(workspace, 'default');
  if (!confirmed(dir, config.branch, true)) return unavailable;
  const scoped = projectKeys('default', config.remote);
  const projects = connection.projects(connection.view());
  const source = projects.find(p => scoped(p.id) === body.project);
  const repo = source && Object.keys(source.repos).find(connection.allowed);
  if (!repo) return changed;
  const team = createTeam(workspace, repo, 'default');
  if (revision('default', team.config()) !== body.team || !team.teamMode()) return changed;
  if (body.action === 'refresh') return team.sync({ push: false }).online ? {} : unavailable;
  const me = identity(root, body.team, roster, team);
  if (body.action === 'identify') {
    const name = body.name;
    if (!present(name) || name.trim() !== name || /[\r\n]/.test(name) || name === 'Me') {
      return { status: 400, error: 'Enter your name for the team.' };
    }
    team.checkProductText('Your name', name, 80);
    if (me) return me === name ? { writer: me } : changed;
    const file = writerFile(root, body.team);
    return commit([{ file, raw: null, next: JSON.stringify({ name }) }], [file + '.lock']) ? { writer: name } : changed;
  }
  if (!present(me) || me === 'Me' || body.writer !== me) return changed;
  team.checkProductText('Your name', me, 80);
  const folder = join(dir, 'repo', 'products');
  const updateProducts = entries => {
    if (!lstatSync(folder).isDirectory() || !trackedProductFile(folder, 'catalog.json')) throw new Error();
    const available = new Set(entries.filter(p => Object.keys(p.repos).some(team.allowed)).map(p => p.id));
    const ids = new Map(entries.flatMap(p => [p.id, ...(p.aliases ?? [])].map(id => [id, p.id])));
    const imported = catalogItems(folder, ids, []);
    const { items, changes, people } = sharedWork(folder, ids, imported);
    const item = items.find(row => row.uuid === body.uuid);
    if (!available.has(source.id)) return { result: changed };
    const input = { ...body, project: source.id };
    if (body.action === 'edit' && Object.hasOwn(body.changes ?? {}, 'project')) {
      const target = entries.find(p => scoped(p.id) === body.changes.project);
      if (!target || !available.has(target.id) || body.before?.project !== body.project) return { result: changed };
      input.changes = { ...body.changes, project: target.id };
      input.before = { ...body.before, project: source.id };
    }
    if (body.action !== 'create' && item?.project !== source.id) {
      const moved = item && input.changes?.project === item.project &&
        Object.entries(input.changes).every(([key, value]) => item[key] === value);
      return { result: moved ? { uuid: item.uuid } : changed };
    }
    for (const value of [input.title, input.description, input.text]) team.checkProductText('This change', value);
    for (const [key, value] of Object.entries(input.changes ?? {})) {
      team.checkProductText('This change', value, undefined, key === 'description' ? item?.description : undefined);
    }
    const author = { me, shared: true, people: [...people, ...(roster?.people ?? []), me] };
    const result = apply(input, items, changes, available, id => ids.get(id), author);
    if (result === conflict) return { result: { status: 409, error: 'The team version changed. Compare it with your draft before saving.' } };
    return result.error ? { result } : { result, next: changes };
  };
  return team.sync({ updateProducts }).result ?? unavailable;
}

export function products(body, activity, sharedUuid) {
  const workspace = workspaceRoot();
  const root = join(workspace, 'products');
  const warnings = [];
  let source = { items: [] }, roster;
  try {
    roster = readRoster(root);
  } catch {
    warnings.push('Could not load the People roster. Check the file and reload.');
  }
  if (body && Object.hasOwn(body, 'team')) {
    try {
      return share(workspace, root, body, roster);
    } catch (error) {
      return error instanceof TeamRefusal ? { status: 400, error: error.message } : unavailable;
    }
  }
  const file = join(root, 'local.json');
  const raw = read(file);
  const local = raw === null ? { version: 1, items: [], edits: [] } : JSON.parse(raw);
  if (local.version !== 1) throw new Error();
  const edits = new Map(local.edits.map(edit => [edit.uuid, edit]));
  try {
    source = imported(root);
  } catch {
    warnings.push('Could not load the Visual Portfolio file. Check the import and reload.');
  }
  const { projects, defaultProjects, projectAliases, pilotProject, incomplete, shared, version } =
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
  const sharedItems = new Set();
  const writable = new Set(projects.filter(p => p.shared).map(p => p.id));
  const team = writable.size ? version : undefined;
  let writer, readOnly = false;
  const people = new Set(roster?.people);
  if (shared) {
    let rows = [];
    try {
      rows = catalogItems(shared, defaultProjects, warnings);
    } catch {
      readOnly = true;
      warnings.push('Could not read the shared catalog. Refresh to try again.');
    }
    try {
      const work = sharedWork(shared, defaultProjects, rows);
      rows = work.items;
      if (team) for (const name of work.people) people.add(name);
    } catch {
      readOnly = true;
      warnings.push('Could not read team changes. Refresh to try again.');
    }
    if (team) {
      try {
        writer = identity(root, team, roster, createTeam(workspace, null, 'default'));
        if (writer) people.add(writer);
      } catch {
        readOnly = true;
        warnings.push('Could not read your team display name. Check your local profile.');
      }
    }
    for (const item of rows) sharedItems.add(item);
    add(rows);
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
    const from = resolveProject(stored);
    const to = resolveProject(current);
    if (!from || from === to) return true;
    return from.startsWith('team:') && to?.startsWith('team:') && from.split(':')[1] === to.split(':')[1];
  };
  const merge = item => {
    const stored = edits.get(item.uuid);
    const edit = sameSource(stored?.sourceProject, item.project) ? stored : null;
    const fromTeam = sharedItems.has(item);
    const canShare = fromTeam && writable.has(item.project);
    delete item.shared;
    if (fromTeam && sharedUuid === item.uuid) {
      return { ...item, shared: canShare, readOnly: readOnly || !canShare, localCopy: Boolean(edit) };
    }
    if (fromTeam && readOnly && !edit) return { ...item, readOnly: true };
    const originalProject = resolveProject(item.project);
    const project = resolveProject(edit?.project);
    const filedUnder = available.has(project) ? project : available.has(originalProject) ? originalProject : 'personal';
    if (!edit) return { ...item, project: filedUnder, ...(canShare && { shared: true }) };
    const updatedAt = Date.parse(item.updatedAt) > Date.parse(edit.updatedAt) ? item.updatedAt : edit.updatedAt;
    const { sourceProject, ...changes } = edit;
    return { ...item, ...changes, project: filedUnder, ...(fromTeam && { shared: false, teamCopy: true }), updatedAt, statusType: edit.status ? null : item.statusType,
      comments: [...item.comments, ...edit.comments] };
  };
  const items = [...importedItems.values(), ...local.items]
    .filter(item => item.uuid !== sharedUuid || sharedItems.has(item)).map(merge);
  if (!body) return {
    projects, pilotProject, projectAliases: Object.fromEntries(projectAliases), people: [...people],
    me: roster?.me ?? 'Me', team, writer, readOnly, items, warning: warnings.join(' ') || undefined,
  };
  const importedProject = importedItems.get(body.uuid)?.project;
  const previous = edits.get(body.uuid);
  if (importedProject && !sameSource(previous?.sourceProject, importedProject)) return conflict;
  if (body.action === 'create') body = { ...body, project: resolveProject(body.project) };
  if (body.action === 'edit' && body.changes?.project) {
    body = { ...body, changes: { ...body.changes, project: resolveProject(body.changes.project) } };
  }
  const result = apply(body, items, local, available, resolveProject, roster && { ...roster, people: [...people] });
  if (result.error) return result;
  if (importedProject) {
    const edit = local.edits.find(row => row.uuid === body.uuid);
    if (edit) edit.sourceProject = source.items.some(i => i.uuid === body.uuid) ? pilot : importedProject;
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
