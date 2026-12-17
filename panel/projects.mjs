import { constants, lstatSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { createTeam, TeamRefusal } from '../skills/oneshot/team.mjs';
import { buckets, closed, homeBucket, isMedia, kinds, statuses } from '../ui/project-model.mjs';
import { archiveMark, archiveState, fileRecords, isStoredBucket, storedBucket } from './project-archive.mjs';
import { projectScope, teamConnections, teamProjects, validScope } from './project-catalog.mjs';
import { pilotCopiesInTeam } from './project-imports.mjs';
import { changeImage, imageAction, privateImages, privateLogo, teamAvatars, teamImages } from './project-images.mjs';
import { mediaTypes, previewProjectMedia, projectMediaFiles, projectMediaLinks, saveProjectMedia } from './project-media.mjs';
import { catalogItems, hasLegacyWork, imported, pilot, present, read, readChanges, readRoster, readWork, records, saveLocal, submissionDigest, workFolder, workMedia } from './project-storage.mjs';
import { revision, workspaceRoot } from './workspace.mjs';

export const requestId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const conflict = { status: 409, error: 'Changed in another tab. Copy your draft and reload to compare.' };
export const unavailable = { status: 503, error: 'Could not confirm the team update. Check your connection and retry.' };
export const changed = { status: 409, reason: 'access', error: 'Workspace or access changed. Check the project before sharing.' };
const moved = { status: 409, reason: 'moved', error: 'This record moved to another project first. Check it before moving it again.' };
const closedProject = { status: 409, reason: 'invalid', error: 'The chosen project is unavailable for sharing. Choose another one.' };
const migrationRequired = { status: 409, error: 'Saved work needs migration before you can save in Projects.' };
const missing = { status: 404, reason: 'missing', error: 'Item unavailable. Reload the page.' };
const recordKey = ({ uuid, scope }) => scope ? `${scope}:${uuid}` : uuid;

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

function invalidEditField(key, value) {
  if (Object.hasOwn(fields, key) && fields[key](value)) return;
  return key === 'status' ? { status: 400, reason: 'status', error: `Choose a status: ${statuses.join(', ')}.` }
    : { status: 400, reason: 'invalid', error: 'Invalid field.' };
}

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
      bucket: homeBucket(kind), status: 'To do', creator: roster?.me ?? 'Me',
      assignee: null, executor: null, plan: null, comments: [], createdAt: updatedAt, updatedAt,
    });
    return { uuid };
  }
  if (!item) return missing;
  let edit = local.edits.find(row => row.uuid === uuid);
  const patch = {};
  if (action === 'comment' && requestId(body.id) && present(body.text)) {
    const comments = edit?.comments ?? [];
    const saved = comments.find(c => c.id === body.id);
    if (saved) return saved.body === body.text && (!roster?.shared || saved.author === roster.me) ? { uuid } : conflict;
    patch.comments = [...comments, { id: body.id, author: roster?.me ?? 'Me', body: body.text, createdAt: updatedAt }];
  } else if (action === 'edit' && body.changes && body.before && Object.keys(body.changes).length) {
    const conflicts = {};
    for (const [key, value] of Object.entries(body.changes)) {
      const problem = invalidEditField(key, value);
      if (problem) return problem;
      if (key === 'project' && !available.has(value)) return { status: 400, reason: 'invalid', error: 'Invalid field.' };
      if (value === item[key]) continue;
      if (key === 'assignee' && value !== null && roster && !roster.people.includes(value)) {
        return { status: 400, reason: 'assignee', error: 'Choose an assignee from People.' };
      }
      if (key === 'bucket' && value === 'archive' && item.openSubtasks) {
        return { status: 400, reason: 'invalid', error: 'Finish its open subtasks before archiving this record.' };
      }
      const before = key === 'project' ? resolveProject(body.before[key]) : body.before[key];
      if ((item[key] ?? null) !== before) conflicts[key] = item[key] ?? null;
      else patch[key] = value;
    }
    if (Object.keys(conflicts).length) return body.operation ? { ...conflict, conflicts } : conflict;
  } else {
    return { status: 400, reason: 'invalid', error: 'Check the title or comment and try again.' };
  }
  if (!Object.keys(patch).length) return { uuid };
  if (patch.status && item.archivedAt) {
    patch.bucket ??= closed(patch) && item.bucket === 'archive' ? 'archive' : homeBucket(item.kind);
  }
  if (!edit) {
    edit = { uuid, comments: [] };
    local.edits.push(edit);
  }
  const mark = archiveMark(item, patch, updatedAt);
  if (mark) local.archive[recordKey(item)] = mark;
  else delete local.archive[recordKey(item)];
  Object.assign(edit, patch, { updatedAt }, patch.bucket && { bucket: storedBucket(patch.bucket) });
  if (roster?.shared) edit.updatedBy = roster.me;
  return { uuid };
}

function sharedWork(folder, ids, imported, snapshot) {
  const { changes } = readChanges(folder, true, snapshot);
  for (const item of changes.items) {
    if (!requestId(item.uuid) || !present(item.project) || !present(item.creator)) throw new Error();
    records([{ attachments: [], ...item }], item.project);
  }
  for (const edit of changes.edits) {
    if (!present(edit.uuid) || !Array.isArray(edit.comments) ||
        edit.comments.some(c => !requestId(c.id) || !present(c.author) || !present(c.body))) throw new Error();
    for (const [key, value] of Object.entries(edit)) {
      if (['uuid', 'comments', 'updatedBy', 'updatedAt'].includes(key)) continue;
      // A teammate's newer copy can store a status this one does not know. Only writes check the name.
      const valid = key === 'status' ? present : key === 'bucket' ? isStoredBucket : Object.hasOwn(fields, key) && fields[key];
      if (!valid || !valid(value)) throw new Error();
    }
  }
  const edits = new Map(changes.edits.map(edit => [edit.uuid, edit]));
  if (edits.size !== changes.edits.length) throw new Error();
  const created = changes.items.filter(item => ids.has(item.project)).map(item => ({ ...item, project: ids.get(item.project) }));
  const source = new Map();
  for (const item of [...imported, ...created]) {
    if (!source.has(item.uuid)) source.set(item.uuid, item);
  }
  const items = fileRecords([...source.values()].flatMap(item => {
    const edit = edits.get(item.uuid);
    if (!edit) return [item];
    const project = edit.project ? ids.get(edit.project) : item.project;
    if (!project) return [];
    return [{ ...item, ...edit, ...archiveState(item, edit, changes.archive[item.uuid]), project,
      statusType: edit.status ? null : item.statusType, comments: [...item.comments, ...edit.comments] }];
  }));
  const people = new Set(items.flatMap(item => [item.creator, item.assignee, ...item.comments.map(comment => comment.author)])
    .filter(name => present(name) && name !== 'Unknown'));
  for (const item of items) {
    const edit = edits.get(item.uuid);
    if (!edit) continue;
    for (const name of [edit.updatedBy, edit.assignee, ...edit.comments.map(c => c.author)]) {
      if (present(name)) people.add(name);
    }
  }
  return { changes, items, people };
}

const writerFile = (root, key) => join(root, 'writer-' + key + '.json');

function validWriter(name) {
  return present(name) && name.trim() === name && !/[\r\n]/.test(name) && name !== 'Me';
}

function identity(root, key, team) {
  const raw = read(writerFile(root, key));
  if (raw === null) return undefined;
  const { name } = JSON.parse(raw);
  if (!validWriter(name)) throw new Error('Invalid team display name.');
  team.checkProjectText('Your name', name, 80);
  return name;
}

function targetFor(connection, body, published) {
  const { team, scoped } = connection;
  const entries = team.projects(published ? team.publishedProjects() : team.view());
  const source = entries.find(p => [p.id, ...(p.aliases ?? [])].some(id => scoped(id) === body.project));
  return { entries, source, repo: source && Object.keys(source.repos).find(team.allowed) };
}

export function validateSubmission(workspace, connection, body) {
  if (body.action === 'edit') {
    const changes = Object.entries(body.changes);
    for (const [key, value] of changes) {
      const problem = invalidEditField(key, value);
      if (problem) return problem;
    }
    if (!changes.length || changes.some(([key]) => !Object.hasOwn(body.before, key))) {
      return { status: 400, reason: 'invalid', error: 'Supply before and changes for each edited field.' };
    }
  }
  if (!connection?.current() || connection.version !== body.team || !targetFor(connection, body, true).repo ||
      !body.writer || identity(workFolder(workspace), connection.writerKey, connection.team) !== body.writer) return changed;
  if (hasLegacyWork(workspace) || hasLegacyWork(connection.repo)) return migrationRequired;
  if (!requestId(body.operation) || !present(body.uuid) || !imageAction(body.action) && !['create', 'edit', 'comment'].includes(body.action)) {
    return { status: 400, reason: 'invalid', error: 'Invalid submitted change.' };
  }
}

export function refreshProjects(connection, version) {
  if (!connection?.current() || connection.version !== version) return changed;
  const { team } = connection;
  const result = team.sync({ push: false, readConnection: true });
  return result.blocked ? result.result : result.online && connection.current() ? {} : unavailable;
}

function share(workspace, root, body, connections) {
  const connection = connections.get(projectScope(body.project));
  if (!connection || connection.version !== body.team || !connection.current()) return changed;
  const { name, scoped, folder, writerKey } = connection;
  const { entries, source, repo } = targetFor(connection, body, Boolean(body.operation));
  if (!source) return changed;
  const repositories = Object.keys(source.repos);
  if (body.action === 'refresh') {
    const candidates = new Set([...repositories, ...entries.flatMap(project => Object.keys(project.repos))]);
    for (const repo of candidates) {
      const team = createTeam(workspace, repo, name);
      if (revision(name, team.config()) === body.team && team.canRead()) {
        return team.sync({ push: false }).online && connection.current() ? {} : unavailable;
      }
    }
    return changed;
  }
  if (!repo) return changed;
  const team = createTeam(workspace, repo, name);
  if (revision(name, team.config()) !== body.team || !team.teamMode()) return changed;
  if (hasLegacyWork(connection.repo)) return migrationRequired;
  if (!body.operation && !connection.checkedHead()) return unavailable;
  const me = identity(root, writerKey, team);
  if (body.action === 'identify') {
    const name = body.name;
    if (!validWriter(name)) return { status: 400, error: 'Enter your name for the team.' };
    team.checkProjectText('Your name', name, 80);
    if (me) return me === name ? { writer: me } : changed;
    const file = writerFile(root, writerKey);
    return commit([{ file, raw: null, next: JSON.stringify({ name }) }], [file + '.lock']) ? { writer: name } : changed;
  }
  if (!me || body.writer !== me) return changed;
  const fingerprint = body.operation && submissionDigest(body);
  const updateWork = (entries, head) => {
    if (hasLegacyWork(connection.repo)) return { result: migrationRequired };
    workFolder(connection.repo);
    const repos = new Map(entries.flatMap(p => {
      const key = Object.keys(p.repos).find(team.allowed);
      return key ? [[p.id, key]] : [];
    }));
    if (!repos.has(source.id)) return { result: changed };
    const ids = new Map(entries.flatMap(p => [p.id, ...(p.aliases ?? [])].map(id => [id, p.id])));
    const rows = catalogItems(folder, ids, [], true);
    const { items, changes, people } = sharedWork(folder, ids, rows);
    for (const person of teamAvatars(changes.images).keys()) people.add(person);
    const item = items.find(row => row.uuid === body.uuid);
    const input = { ...body, project: source.id };
    const sources = [repos.get(source.id)];
    if (body.action === 'edit' && Object.hasOwn(body.changes ?? {}, 'project')) {
      const target = entries.find(p => scoped(p.id) === body.changes.project);
      if (!target || !repos.has(target.id)) return { result: closedProject };
      if (body.before?.project !== body.project) return { result: moved };
      input.changes = { ...body.changes, project: target.id };
      input.before = { ...body.before, project: source.id };
      sources.push(repos.get(target.id));
    }
    const receipt = fingerprint && changes.receipts?.[body.operation];
    if (receipt) return { result: receipt === fingerprint ? { uuid: body.uuid } : changed };
    if (imageAction(body.action)) {
      if (!requestId(body.operation) || !requestId(body.uuid) || scoped(source.id) !== body.project ||
          body.scope !== undefined && body.scope !== connection.scope) return { result: changed };
      const published = team.projects(team.publishedProjects(head)).find(p => p.id === source.id);
      if (!published) return { result: changed };
      const update = changeImage(root, body, source.id, changes, published.aliases, writerKey);
      if (update.next) (changes.receipts ??= {})[body.operation] = fingerprint;
      return { ...update, sources };
    }
    if (body.action !== 'create' && item?.project !== source.id) {
      if (!item) return { result: missing };
      const arrived = input.changes?.project === item.project &&
        Object.entries(input.changes).every(([key, value]) => item[key] === value);
      if (arrived) return { result: { uuid: item.uuid } };
      const currentRepo = repos.get(item.project);
      if (!body.operation || !currentRepo) return { result: changed };
      if (Object.hasOwn(input.changes ?? {}, 'project')) return { result: moved };
      sources.push(currentRepo);
    }
    try {
      for (const value of [input.title, input.description, input.text]) team.checkProjectText('This change', value);
      for (const [key, value] of Object.entries(input.changes ?? {})) {
        team.checkProjectText('This change', value, undefined, key === 'description' ? item?.description : undefined);
      }
    } catch (error) {
      throw Object.assign(error, { reason: 'invalid' });
    }
    const author = { me, shared: true, people: [...people, me] };
    const previous = item?.description ?? '';
    const result = apply(input, items, changes, repos, id => ids.get(id), author);
    if (result === conflict || result.conflicts) {
      const current = result.conflicts && Object.fromEntries(Object.entries(result.conflicts)
        .map(([key, value]) => [key, key === 'project' ? scoped(value) : value]));
      return { result: { status: 409, error: 'Review the fields that changed in the team version.',
        ...(current ? { conflicts: current } : { reason: 'invalid' }) } };
    }
    if (result.error) return { result };
    if (fingerprint) (changes.receipts ??= {})[body.operation] = fingerprint;
    const description = input.action === 'edit' ? input.changes?.description : input.action === 'create' ? input.description : undefined;
    const media = typeof description === 'string' && description !== previous ? projectMediaFiles(root,
      { scope: connection.scope, team: body.team, projects: repos, uuid: body.uuid }, description, previous,
      name => workMedia(connection.repo, head, name)) : [];
    return { result, next: changes, sources, media };
  };
  return team.sync({ updateWork }).result ?? unavailable;
}

function scopedWork(connection, { ids, projects, aliases }, root, warnings, head) {
  const { folder, name, label, scope, version } = connection;
  const people = new Set();
  let items = [];
  let images = { avatars: {} };
  const migrating = hasLegacyWork(connection.repo);
  let readOnly = !head || migrating;
  if (migrating) warnings.push(`Saved work in ${label} needs migration before sharing.`);
  else if (readOnly && projects.length) warnings.push(`The shared catalog in ${label} is unavailable. Try again after workspace sync finishes.`);
  if (!readOnly) {
    const snapshot = readWork(connection.repo, head);
    try {
      items = catalogItems(folder, ids, warnings, true, snapshot);
    } catch {
      readOnly = true;
      warnings.push(`Could not read the shared catalog in ${label}. Refresh to try again.`);
    }
    if (!readOnly) {
      try {
        const work = sharedWork(folder, ids, items, snapshot);
        images = teamImages(connection, projects, people, work.changes.images, aliases);
        items = work.items;
        for (const person of work.people) people.add(person);
      } catch {
        readOnly = true;
        warnings.push(`Could not read team changes in ${label}. Refresh to try again.`);
      }
    }
  }
  let writer;
  try {
    writer = identity(root, connection.writerKey, connection.team);
    if (writer) people.add(writer);
  } catch {
    readOnly = true;
    warnings.push(`Could not read your team display name for ${label}. Check your local profile.`);
  }
  if (!connection.current()) throw new Error('Workspace changed during read.');
  return { items: items.map(item => ({ ...item, scope })), workspace: { name, version, writer, readOnly, people: [...people], ...images } };
}

function readLocal(root, teams, warnings, local) {
  let roster, imports, source = { items: [] };
  try {
    roster = readRoster(root);
  } catch {
    warnings.push('Could not load the People roster. Check the file and reload.');
  }
  try {
    imports = JSON.parse(read(join(root, 'imports.json')));
  } catch {
    warnings.push('Could not read the imported project locations. Check the file and reload.');
  }
  try {
    source = imported(root);
  } catch {
    warnings.push('Could not load the project import. Check the files and reload.');
  }
  const projects = [{ id: 'personal', name: 'Personal' }];
  const items = new Map();
  const bound = teams.get(projectScope(imports?.pilotProject));
  const pilotProject = bound?.catalog.ids.get(imports.pilotProject.split(':').at(-1)) ?? pilot;
  for (const item of source.items) items.set(item.uuid, { ...item, project: pilotProject });
  try {
    const { catalog } = teams.get(imports?.catalog) ?? {};
    if (catalog || !imports?.catalog) {
      for (const item of catalogItems(root, catalog?.ids, warnings)) {
        if (!items.has(item.uuid)) items.set(item.uuid, { ...item,
          relatedProjects: item.relatedProjects?.map(key => catalog?.ids.get(key)).filter(Boolean) });
      }
    }
  } catch {
    warnings.push('Could not load the local catalog. Check the import and reload.');
  }
  if (pilotProject === pilot) {
    const filed = local.items.some(item => item.project === pilot) || local.edits.some(edit => edit.project === pilot);
    const project = { id: pilot, name: source.project?.name || 'Visual Portfolio' };
    if (!source.items.length && !filed) project.logo = privateLogo(root, pilot, warnings);
    if (source.items.length || filed || project.logo?.src) projects.push(project);
  } else if (!bound.workspace.readOnly) {
    const writable = new Set(bound.catalog.projects.filter(project => project.shared).map(project => project.id));
    const confirmed = bound.items.filter(item => writable.has(item.project));
    for (const uuid of pilotCopiesInTeam(source.items, confirmed, local.edits)) items.delete(uuid);
  }
  return { projects, items, roster, pilotProject };
}

export function projects(body, activity, sharedUuid, scope) {
  if (sharedUuid && !validScope.test(scope ?? '')) return { status: 400, error: 'Choose a workspace for the team record.' };
  const workspace = workspaceRoot();
  const root = workFolder(workspace);
  const migrating = hasLegacyWork(workspace);
  if (migrating && body && body.action !== 'refresh') return migrationRequired;
  const warnings = migrating ? [migrationRequired.error] : [];
  const connections = teamConnections(workspace, warnings);
  if (body && Object.hasOwn(body, 'team')) {
    try {
      return share(workspace, root, body, connections);
    } catch (error) {
      return error instanceof TeamRefusal ? { status: 400, reason: error.reason ?? 'workspace', error: error.message } : unavailable;
    }
  }
  const { raw, changes: local } = readChanges(root);
  const edits = new Map(local.edits.map(edit => [recordKey(edit), edit]));
  const teams = new Map();
  for (const connection of connections.values()) {
    try {
      const head = connection.readHead();
      const catalog = teamProjects(connection, !body && activity, connection.syncing() ? head : undefined);
      teams.set(connection.scope, { catalog, ...scopedWork(connection, catalog, root, warnings, head) });
    } catch {
      warnings.push(`Could not load ${connection.label}. Check the connection and reload.`);
    }
  }
  const { projects, items: importedItems, roster, pilotProject } = readLocal(root, teams, warnings, local);
  if (imageAction(body?.action)) {
    if (body.scope !== undefined || !requestId(body.operation) || !requestId(body.uuid) ||
        !projects.some(p => p.id === body.project) || body.action === 'avatar' && body.project !== 'personal') return changed;
    return changeImage(root, body, body.project).result;
  }
  const avatar = !body && privateImages(root, projects, warnings);
  const workspaces = Object.fromEntries([...teams].map(([key, { workspace }]) => [key, workspace]));
  const aliases = new Map([...teams.values()].flatMap(({ catalog }) => catalog.aliases));
  for (const { catalog } of teams.values()) projects.push(...catalog.projects);
  const available = new Set(projects.map(p => p.id));
  const writable = new Set(projects.filter(p => p.shared).map(p => p.id));
  const resolveProject = id => id === pilot ? pilotProject : aliases.get(id) ?? id;
  const teamItems = [...teams.values()].flatMap(({ catalog, items }) => items.map(item => ({
    ...item, relatedProjects: item.relatedProjects?.map(key => catalog.ids.get(key)).filter(Boolean),
  })));
  const personalItems = [...importedItems.values(), ...local.items].map(({ scope, ...item }) => item);
  const originals = [...teamItems, ...personalItems];
  const merge = item => {
    const edit = edits.get(recordKey(item));
    const canShare = item.scope && writable.has(item.project) && !workspaces[item.scope].readOnly;
    const originalProject = resolveProject(item.project);
    const destination = resolveProject(edit?.project);
    const project = available.has(destination) ? destination : available.has(originalProject) ? originalProject : 'personal';
    if (item.scope && sharedUuid === item.uuid && scope === item.scope) {
      return { ...item, shared: canShare, readOnly: !canShare, localCopy: Boolean(edit) };
    }
    if (!edit) return { ...item, project, ...(item.scope && { shared: Boolean(canShare), readOnly: !canShare }) };
    const updatedAt = Date.parse(item.updatedAt) > Date.parse(edit.updatedAt) ? item.updatedAt : edit.updatedAt;
    const { sourceProject, scope: editScope, ...changes } = edit;
    const comments = item.scope ? item.comments.map(comment => ({ ...comment, authorScope: item.scope })) : item.comments;
    return { ...item, ...changes, ...archiveState(item, edit, local.archive[recordKey(item)]), project, updatedAt,
      ...(item.scope && { shared: false, teamCopy: true, teamProject: originalProject }),
      statusType: edit.status ? null : item.statusType, comments: [...comments, ...edit.comments] };
  };
  const items = fileRecords(originals.map(merge));
  if (!body) return {
    projects, avatar, pilotProject, projectAliases: Object.fromEntries(aliases), people: roster?.people ?? [],
    me: roster?.me ?? 'Me', workspaces, items, warning: warnings.join(' ') || undefined,
  };
  const editScope = body.scope;
  if (editScope !== undefined && (typeof editScope !== 'string' || !validScope.test(editScope) || body.action === 'create')) return changed;
  if (Object.hasOwn(body, 'operation')) {
    if (!requestId(body.operation) || !present(body.uuid) || !['create', 'edit', 'comment'].includes(body.action)) {
      return { status: 400, error: 'Invalid submitted change.' };
    }
    const digest = submissionDigest(body);
    const receipts = local.receipts ??= {};
    if (typeof receipts !== 'object' || Array.isArray(receipts)) return conflict;
    if (Object.hasOwn(receipts, body.operation)) {
      return receipts[body.operation] === digest ? { uuid: body.uuid } : { status: 409, error: 'Operation already used for a different change.' };
    }
    receipts[body.operation] = digest;
  }
  const scoped = items.filter(item => item.scope === editScope);
  const localChanges = { ...local, edits: local.edits.filter(edit => edit.scope === editScope) };
  if (body.action === 'create') body = { ...body, project: resolveProject(body.project) };
  if (body.action === 'edit' && body.changes?.project) {
    const project = resolveProject(body.changes.project);
    if (editScope && projectScope(project) && projectScope(project) !== editScope) return changed;
    body = { ...body, changes: { ...body.changes, project } };
  }
  const result = apply(body, scoped, localChanges, available, resolveProject, roster);
  if (result.error) return result;
  const edit = localChanges.edits.find(row => row.uuid === body.uuid);
  if (edit && !edits.has(recordKey({ uuid: body.uuid, scope: editScope }))) {
    if (editScope) edit.scope = editScope;
    const source = originals.find(item => item.uuid === body.uuid && item.scope === editScope);
    if (source && (source.scope || importedItems.has(source.uuid))) edit.sourceProject = source.project;
    local.edits.push(edit);
  }
  return saveLocal(root, raw, local) ? result : conflict;
}

export function uploadProjectMedia({ uuid, project, scope, team }, type, bytes) {
  if (!present(uuid) || !present(project) || scope !== undefined && !validScope.test(scope) ||
      team !== undefined && !validScope.test(team)) return { status: 400, error: 'Choose a record and destination for the file.' };
  const workspace = workspaceRoot();
  const root = workFolder(workspace);
  if (hasLegacyWork(workspace)) return migrationRequired;
  if (team !== undefined) {
    const targetScope = projectScope(project);
    if (!targetScope || scope && scope !== targetScope) return changed;
    const connection = teamConnections(workspace).get(targetScope);
    if (!connection?.current() || connection.version !== team || hasLegacyWork(connection.repo)) return changed;
    const head = connection.readHead();
    if (!head) return unavailable;
    const { ids, projects } = teamProjects(connection, null, head);
    if (!projects.some(row => row.id === project && row.shared)) return changed;
    const snapshot = readWork(connection.repo, head);
    const rows = catalogItems(connection.folder, ids, [], true, snapshot);
    const { items } = sharedWork(connection.folder, ids, rows, snapshot);
    if (!items.some(row => row.uuid === uuid && row.project === project)) return missing;
    if (!connection.current()) return changed;
    return saveProjectMedia(root, { uuid, project: project.split(':').at(-1), scope: targetScope, team }, type, bytes);
  }
  if (!projects().items.some(row => row.uuid === uuid && row.project === project && row.scope === scope)) return missing;
  return saveProjectMedia(root, { uuid }, type, bytes);
}

export async function media(path, range, res) {
  const [kind, ...parts] = path.split('/');
  const name = parts.at(-1);
  if (!isMedia(name)) return false;
  const workspace = workspaceRoot();
  let local, file, stream, size;
  let current;
  const isDirectory = path => lstatSync(path, { throwIfNoEntry: false })?.isDirectory();
  if (kind === 'personal' && parts.length === 1) {
    const root = workFolder(workspace);
    const dir = [join(root, pilot + '-media'), join(root, 'media')].find(dir =>
      isDirectory(dir) && lstatSync(join(dir, name), { throwIfNoEntry: false })?.isFile());
    if (!dir) return false;
    local = join(dir, name);
  } else if (kind === 'team' && parts.length === 2 && validScope.test(parts[0])) {
    const connection = teamConnections(workspace).get(parts[0]);
    const head = connection?.readHead();
    if (!head) return false;
    current = connection.current;
    const { repo, folder } = connection;
    const { ids } = teamProjects(connection, null, head);
    const snapshot = readWork(repo, head);
    const rows = catalogItems(folder, ids, [], true, snapshot);
    const original = rows.some(item => item.attachments.some(a => a.localFile === name));
    const blob = workMedia(repo, head, name);
    const linked = blob && (original || sharedWork(folder, ids, rows, snapshot).items.some(item =>
      projectMediaLinks(item.description).some(ref => ref.team && (!ref.scope || ref.scope === connection.scope) && ref.name === name)));
    if (linked) ({ size, stream } = blob);
    else local = previewProjectMedia(workFolder(workspace), connection, connection.team.projects(connection.team.publishedProjects(head)), name);
  } else {
    return false;
  }
  const ext = name.split('.')[1];
  try {
    if (local) {
      file = await open(local, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await file.stat();
      if (!stat.isFile()) return false;
      size = stat.size;
      stream = (start, end) => file.createReadStream({ start, end });
    }
    if (!size || current && !current()) return false;
    const match = /^bytes=(?:(\d+)-(\d*)|-(\d+))$/.exec(range);
    const suffix = match?.[3];
    const start = suffix ? Math.max(0, size - Number(suffix)) : Number(match?.[1] ?? 0);
    const end = !suffix && match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
      return true;
    }
    res.writeHead(match ? 206 : 200, {
      'Content-Type': mediaTypes[ext], 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
      ...(match && { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size }),
    });
    await pipeline(stream(start, end), res);
    return true;
  } finally {
    await file?.close();
  }
}
