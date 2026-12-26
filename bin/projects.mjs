import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileIn, openMedia, readUpload, typeOf } from '../panel/project-media.mjs';
import { readChanges, workFolder, present } from '../panel/project-storage.mjs';
import { attachMedia, mediaFile, projects, requestId } from '../panel/projects.mjs';
import { workspaceRoot } from '../panel/workspace.mjs';
import { CloudRefusal as TeamRefusal, fileRequest, get, patch, post, signedIn } from '../panel/cloud.mjs';
import { buckets, closed, isDocument, kinds, priorities, searchWords, statuses, titleFirst } from '../ui/project-model.mjs';

const commands = {
  search: ['query', 'all'],
  read: ['id', 'uuid', 'reference'],
  create: ['operation', 'title', 'kind', 'description', 'parentId'],
  edit: ['operation', 'uuid', 'before', 'changes', 'replace', 'replacesOperation'],
  comment: ['operation', 'uuid', 'text'],
  file: ['file'],
  attach: ['operation', 'uuid', 'path', 'name'],
};
const allowed = { status: statuses, kind: kinds, bucket: Object.keys(buckets), priority: [null, ...priorities] };
const usage = `oner login | oner logout
oner projects list
oner projects <command> --stdin

Send one JSON object with project (the exact id from oner projects list) and the fields below.
${Object.entries(commands).map(([name, keys]) => name + '  ' + keys.join(', ')).join('\n')}

Search current work by default, or set all to true to include completed and archived records.
Finished work is in the archive bucket after 30 days. Edit bucket to archive or restore a record.
Use a fresh lowercase UUID for operation, reused only for an identical retry.
Create uses operation as the record uuid. Edit needs previous values in before.
file takes the address of an image or another file from read and returns its path on this computer.
attach adds the file at path to a record; name, with its extension, is optional. Personal takes images and videos.
Team projects (ids such as p-0123456789) live in Oner Cloud and need \`oner login\`; Personal stays on this computer.

Values a write accepts, spelled exactly. list, search and read return these in allowed.
${Object.entries(allowed).map(([name, values]) => name + '  ' + values.map(String).join(', ')).join('\n')}
assignee  null or a name from allowed in search or read. Personal without that list takes any name.
project  the id of a writable project, from list
title, description, executor and plan take text. null clears executor, plan or priority.
read returns priority as { value, name }; before and changes name the level.
parentId  the id of the main task in the same project, or null for none.
groupTitle  the section of the project's documents a document stands in, or null for none.

Only confirmed writes exit 0. Check state and error in the JSON response.`;

class InputError extends Error {}
function requireInput(condition, message) {
  if (!condition) throw new InputError(message);
}
const blocked = error => ({ state: 'blocked', error });
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const cloudId = /^p-[a-f0-9]{10,32}$/;
const summary = ({ id, uuid, title, status, kind, bucket, assignee }) => ({ id, uuid, title, status, kind, bucket, assignee });
const visible = item => !item.agentActivity && item.bucket !== 'archive' && (!closed(item) || isDocument(item.kind));

function input(action) {
  requireInput(Object.hasOwn(commands, action) && process.argv.length === 5 && process.argv[4] === '--stdin', usage);
  let data;
  try { data = JSON.parse(readFileSync(0, 'utf8')); }
  catch { throw new InputError('Send one JSON object on stdin.'); }
  requireInput(object(data) && present(data.project), 'Choose a project id from oner projects list.');
  requireInput(Object.keys(data).every(key => key === 'project' || commands[action].includes(key)), 'Unexpected field. See oner projects --help.');
  requireInput(data.all === undefined || typeof data.all === 'boolean', 'all must be a boolean.');
  return data;
}

// A refused cloud write keeps its reason; a 409 carries the values that changed meanwhile.
function cloudError(error) {
  if (!(error instanceof TeamRefusal)) throw error;
  return { state: error.status === 409 ? 'conflict' : 'blocked', error: error.message, conflicts: error.details?.current };
}

const members = () => get('/api/members').members.map(member => member.name);

function cloudRead(action, data) {
  const { project, id, reference, query = '', all } = data;
  const context = { freshness: 'current', project, allowed: { ...allowed, assignee: [null, ...members()] } };
  if (action === 'search') {
    requireInput(typeof query === 'string', 'Use a string for query.');
    const needle = query.trim().toLowerCase();
    const words = searchWords(needle);
    const first = get('/api/records', { project, ...(words.length && { query: words.join(' ') }), all: 'true' }).records
      .filter(item => words.every(word => !/^[a-z]+-\d+$/.test(word) || item.id.toLowerCase() === word || item.title.toLowerCase().includes(word)));
    const rows = titleFirst(first.filter(item => all || visible(item)), words);
    const exact = rows.filter(item => item.id.toLowerCase() === needle);
    return { ...context, items: (exact.length ? exact : rows).map(summary) };
  }
  requireInput([id, data.uuid, reference].filter(value => value !== undefined).length === 1 &&
    (present(id) || present(data.uuid) || typeof reference === 'string' && /^oner:[\w-]+$/.test(reference)),
    'Choose one exact id, uuid or Oner reference.');
  let uuid = reference ? reference.slice(5) : data.uuid;
  if (!uuid) {
    uuid = get('/api/records', { project, query: id, all: 'true' }).records.find(item => item.id === id)?.uuid;
    requireInput(uuid, 'No unique record here. Check the project and uuid.');
  }
  const item = get(`/api/records/${encodeURIComponent(uuid)}`);
  requireInput(reference || item.project === project, 'No unique record here. Check the project and uuid.');
  return { ...context, project: item.project, item };
}

// Team files are read from a copy in the temporary folder.
async function openFile(data, team) {
  const name = fileIn(String(data.file));
  requireInput(name, 'Give file an address from read, such as /files/… or /project-media/….');
  if (!team) {
    const path = mediaFile(name);
    requireInput(path, 'No such file on this computer.');
    const { image, note, ...file } = openMedia(path);
    return { freshness: 'local', project: data.project, ...file };
  }
  const response = await fileRequest('GET', `/files/${name}`, { timeoutMs: 120_000 });
  if (!response.ok) return blocked(response.status === 404 ? 'No such file.' : `Oner Cloud answered ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const path = join(mkdtempSync(join(tmpdir(), 'oner-')), name);
  writeFileSync(path, bytes, { mode: 0o600 });
  return { freshness: 'current', project: data.project, contentType: response.headers.get('content-type'), size: bytes.length, path };
}

async function attach({ project, operation, uuid, path, name = path }, team) {
  requireInput(requestId(operation), 'Use a lowercase UUID for operation.');
  requireInput(present(uuid), 'Read the item first and supply its uuid.');
  requireInput(present(path) && present(name), 'Give the path of the file.');
  const { bytes, error } = readUpload(resolve(path));
  if (error) return blocked(error);
  const title = name.trim().split('/').at(-1);
  if (!team) {
    const saved = attachMedia({ uuid, project, operation, name: title, bytes });
    return saved.error ? { ...saved, state: 'blocked' } : { state: 'confirmed', uuid, operation, ...saved };
  }
  const record = `/api/records/${encodeURIComponent(uuid)}`;
  requireInput(get(record).project === project, 'No unique record here. Check the project and uuid.');
  const type = typeOf(title);
  const response = await fileRequest('POST', `/api/files?name=${encodeURIComponent(title)}`, { headers: type ? { 'content-type': type } : {}, body: bytes, timeoutMs: 120_000 });
  const stored = await response.json().catch(() => null);
  if (!response.ok) return blocked(stored?.error?.message ?? 'Oner Cloud refused the file.');
  const { url, contentType, size } = post(`${record}/attachments`, { operation, name: title, key: stored.key });
  return { state: 'confirmed', uuid, operation, name: title, url, contentType, size };
}

function cloudWrite(action, data) {
  const { project, operation, uuid } = data;
  requireInput(requestId(operation), 'Use a lowercase UUID for operation.');
  if (action !== 'create') requireInput(present(uuid), 'Read the item first and supply its uuid.');
  if (action === 'create') {
    requireInput(present(data.title), 'Give the record a title.');
    const created = post('/api/records', { operation, project, title: data.title, description: data.description, kind: data.kind ?? 'task',
      ...(present(data.parentId) && { parentId: data.parentId }) });
    return { state: 'confirmed', uuid: created.uuid, operation };
  }
  const current = get(`/api/records/${encodeURIComponent(uuid)}`);
  requireInput(current.project === project, 'No unique record here. Check the project and uuid.');
  if (action === 'comment') {
    requireInput(present(data.text), 'Give the comment some text.');
    post(`/api/records/${encodeURIComponent(uuid)}/comments`, { operation, text: data.text });
    return { state: 'confirmed', uuid, operation };
  }
  requireInput(object(data.before) && object(data.changes) && Object.keys(data.changes).length &&
    Object.keys(data.changes).every(key => Object.hasOwn(data.before, key)), 'Supply before and changes for each edited field.');
  for (const [key, values] of Object.entries(allowed)) {
    const value = data.changes[key];
    requireInput(value === undefined || values.includes(value), `Choose a ${key}: ${values.map(String).join(', ')}.`);
  }
  patch(`/api/records/${encodeURIComponent(uuid)}`, { operation, before: data.before, changes: data.changes });
  return { state: 'confirmed', uuid, operation };
}

function personalRead(action, data) {
  const { project, id, reference, query = '', all } = data;
  if (action === 'read') {
    requireInput([id, data.uuid, reference].filter(value => value !== undefined).length === 1 &&
      (present(id) || present(data.uuid) || typeof reference === 'string' && /^oner:[\w-]+$/.test(reference)),
      'Choose one exact id, uuid or Oner reference.');
  }
  const uuid = reference ? reference.slice(5) : data.uuid;
  const catalog = projects();
  requireInput(catalog.projects.some(p => p.id === project), 'Unknown project. Check oner projects list.');
  const context = { freshness: 'local', project, warning: catalog.warning,
    allowed: { ...allowed, ...(catalog.people.length && { assignee: [null, ...catalog.people] }) } };
  const inProject = item => item.project === project;
  const rows = catalog.items.filter(item => action === 'search' || (uuid ? item.uuid === uuid : item.id === id));
  if (action === 'search') {
    requireInput(typeof query === 'string', 'Use a string for query.');
    const needle = query.trim().toLowerCase();
    const words = searchWords(needle);
    const shown = rows.filter(item => inProject(item) && (all || visible(item)));
    const exact = shown.some(item => item.id.toLowerCase() === needle);
    const items = titleFirst(shown.filter(item => {
      if (exact) return item.id.toLowerCase() === needle;
      const text = [item.title, item.description].join(' ').toLowerCase();
      return words.every(word => item.id.toLowerCase() === word || text.includes(word));
    }), words).map(summary);
    return { ...context, items };
  }
  const records = rows.filter(inProject);
  requireInput(records.length === 1, 'No unique record here. Check the project and uuid.');
  return { ...context, item: records[0] };
}

function personalWrite(action, data) {
  const { project, operation, uuid } = data;
  const catalog = projects();
  requireInput(catalog.projects.some(p => p.id === project), 'Check the project in oner projects list.');
  requireInput(requestId(operation), 'Use a lowercase UUID for operation.');
  if (action !== 'create') requireInput(present(uuid), 'Read the item first and supply its uuid.');
  const body = { action, ...data };
  if (action === 'create') {
    requireInput(present(data.title), 'Give the record a title.');
    body.uuid = operation;
    body.kind ??= 'task';
  } else if (action === 'comment') {
    requireInput(present(data.text), 'Give the comment some text.');
    body.id = operation;
  } else {
    if (data.replace !== undefined || data.replacesOperation !== undefined) requireInput(false, 'Only team edits have conflict identifiers.');
    requireInput(object(data.before) && object(data.changes) && Object.keys(data.changes).length &&
      Object.keys(data.changes).every(key => Object.hasOwn(data.before, key)), 'Supply before and changes for each edited field.');
    if (Object.hasOwn(data.changes, 'project')) {
      requireInput(catalog.projects.some(p => p.id === data.changes.project), 'Move records only between personal projects.');
    }
  }
  if (action !== 'create' && !catalog.items.some(item => item.uuid === uuid && item.project === project)) {
    requireInput(readChanges(workFolder(workspaceRoot())).changes.receipts?.[operation] !== undefined, 'No matching record in this project.');
  }
  const result = projects(body);
  if (result.error) return { ...result, state: result.conflicts ? 'conflict' : 'blocked' };
  return { state: 'confirmed', uuid: result.uuid, operation };
}

function list() {
  const catalog = projects();
  const out = { warning: catalog.warning, allowed, projects: catalog.projects };
  if (signedIn()) {
    try {
      out.projects.push(...get('/api/projects').projects.map(project => ({ ...project, shared: true, cloud: true })));
    } catch (error) {
      if (!(error instanceof TeamRefusal)) throw error;
      out.warning = [out.warning, error.message].filter(Boolean).join(' ');
    }
  }
  return out;
}

async function run(action) {
  if (action === 'list' && process.argv.length === 4) return list();
  const data = input(action);
  const team = cloudId.test(data.project);
  if (team && !signedIn()) return blocked('Sign in to Oner Cloud with `oner login` to use team projects.');
  try {
    if (action === 'file') return await openFile(data, team);
    if (action === 'attach') return await attach(data, team);
    if (action === 'search' || action === 'read') return team ? cloudRead(action, data) : personalRead(action, data);
    return team ? cloudWrite(action, data) : personalWrite(action, data);
  } catch (error) {
    return cloudError(error);
  }
}

const action = process.argv[3];
if (action === '--help') console.log(usage);
else {
  try {
    const result = await run(action);
    console.log(JSON.stringify(result));
    if (result.state && result.state !== 'confirmed') process.exitCode = 1;
  } catch (error) {
    const expected = error instanceof InputError || error instanceof TeamRefusal;
    console.log(JSON.stringify(blocked(expected ? error.message : 'Cannot open Projects. Check workspace storage and access.')));
    process.exitCode = error instanceof InputError ? 2 : 1;
  }
}
