import { readFileSync } from 'node:fs';
import { projectScope, teamConnections } from '../panel/project-catalog.mjs';
import { present, readChanges, submissionDigest, workFolder } from '../panel/project-storage.mjs';
import { projectSubmissions, resolveProjectSubmission, submitProject, syncProjectWorkspace } from '../panel/project-sync.mjs';
import { projects, refreshProjects, requestId } from '../panel/projects.mjs';
import { workspaceRoot } from '../panel/workspace.mjs';
import { createTeam, TeamRefusal } from '../skills/oneshot/team.mjs';
import { addTask } from '../skills/oneshot/team-tasks.mjs';
import { teamRepoKey } from '../skills/oneshot/workspace.mjs';
import { buckets, closed, isDocument, kinds, projectWrite, statuses } from '../ui/project-model.mjs';

const commands = {
  search: ['query', 'all', 'refresh'],
  read: ['id', 'uuid', 'reference', 'refresh'],
  identify: ['team', 'name'],
  register: ['team', 'writer', 'uuid', 'goal'],
  create: ['team', 'writer', 'operation', 'title', 'kind', 'description'],
  edit: ['team', 'writer', 'operation', 'uuid', 'before', 'changes', 'replace', 'replacesOperation'],
  comment: ['team', 'writer', 'operation', 'uuid', 'text'],
  retry: ['team', 'writer', 'operation'],
};
const allowed = { status: statuses, kind: kinds, bucket: Object.keys(buckets) };
const usage = `oner projects list
oner projects <command> --stdin

Send one JSON object with project (the exact id from the session context or list) and the fields below.
${Object.entries(commands).map(([name, keys]) => name + '  ' + keys.join(', ')).join('\n')}

Reads use the local snapshot unless refresh is true. Read by id or uuid.
Search current work by default, or set all to true to include completed and archived records.
Finished work is in the archive bucket after 30 days. Edit bucket to archive or restore a record.
Copy team and writer from search, read or list for team writes. Set a missing writer with identify.
Use a fresh lowercase UUID for operation, reused only for an identical retry.
Create uses operation as the record uuid. Edit needs previous values in before.

Values a write accepts, spelled exactly. list, search and read return these in allowed.
${Object.entries(allowed).map(([name, values]) => name + '  ' + values.join(', ')).join('\n')}
assignee  null or a name from allowed in search or read. Personal without that list takes any name.
project  the id of a writable project in the same workspace, from list
title, description, executor and plan take text. null clears executor or plan.

Only confirmed writes exit 0. Check state and error in the JSON response.`;

class InputError extends Error {}
function requireInput(condition, message) {
  if (!condition) throw new InputError(message);
}
const blocked = error => ({ state: 'blocked', error });
const object = value => value && typeof value === 'object' && !Array.isArray(value);

function input(action) {
  requireInput(Object.hasOwn(commands, action) && process.argv.length === 5 && process.argv[4] === '--stdin', usage);
  let data;
  try { data = JSON.parse(readFileSync(0, 'utf8')); }
  catch { throw new InputError('Send one JSON object on stdin.'); }
  requireInput(object(data) && present(data.project), 'Choose a project id from oner projects list.');
  requireInput(Object.keys(data).every(key => key === 'project' || commands[action].includes(key)), 'Unexpected field. See oner projects --help.');
  for (const key of ['all', 'refresh']) {
    requireInput(data[key] === undefined || typeof data[key] === 'boolean', key + ' must be a boolean.');
  }
  return data;
}

function filedIn(item, project, scope) {
  return item.scope === scope && (item.project === project || project === 'personal' && projectScope(item.project));
}

function allowedIn(catalog, scope) {
  if (!scope) return { ...allowed, ...(catalog.people.length && { assignee: [null, ...catalog.people] }) };
  const { team } = teamConnections(workspaceRoot()).get(scope);
  const shareable = name => {
    try {
      team.checkProjectText('Assignee', name);
      return true;
    } catch (error) {
      if (error instanceof TeamRefusal) return false;
      throw error;
    }
  };
  return { ...allowed, assignee: [null, ...catalog.workspaces[scope].people.filter(shareable)] };
}

function read(action, data, scope) {
  const { project, id, reference, query = '', all } = data;
  if (action === 'read') {
    requireInput([id, data.uuid, reference].filter(value => value !== undefined).length === 1 &&
      (present(id) || present(data.uuid) || typeof reference === 'string' && /^oner:[\w-]+$/.test(reference)),
      'Choose one exact id, uuid or Oner reference.');
  }
  const uuid = reference ? reference.slice(5) : data.uuid;
  let refreshed;
  if (scope && data.refresh) {
    const connection = teamConnections(workspaceRoot()).get(scope);
    const result = refreshProjects(connection, connection?.version);
    if (result.error) return blocked(result.error);
    refreshed = connection;
  }
  const catalog = projects();
  requireInput(catalog.projects.some(p => p.id === project), 'Unknown project. Check oner projects list.');
  const { version: team, writer = scope && null } = catalog.workspaces[scope] ?? {};
  const context = { freshness: refreshed ? 'current' : 'local', project, team, writer, warning: catalog.warning, allowed: allowedIn(catalog, scope) };
  const shared = item => item.teamCopy
    ? projects(undefined, undefined, item.uuid, scope).items.find(row => row.uuid === item.uuid && row.scope === scope)
    : item;
  const rows = catalog.items.filter(item => item.scope === scope &&
    (action === 'search' || (uuid ? item.uuid === uuid : item.id === id))).map(shared);
  if (rows.includes(undefined) || refreshed && !refreshed.current()) return blocked('Workspace changed during read. Refresh and retry.');
  const inProject = item => filedIn(item, project, scope);
  if (action === 'search') {
    requireInput(typeof query === 'string', 'Use a string for query.');
    const needle = query.trim().toLowerCase();
    const words = needle.split(/\s+/);
    const visible = rows.filter(item => {
      if (!inProject(item)) return false;
      return all || !item.agentActivity && item.bucket !== 'archive' && (!closed(item) || isDocument(item.kind));
    });
    const exact = visible.some(item => item.id.toLowerCase() === needle);
    const items = visible.filter(item => {
      if (exact) return item.id.toLowerCase() === needle;
      const text = [item.title, item.description].join(' ').toLowerCase();
      return words.every(word => item.id.toLowerCase() === word || text.includes(word));
    }).map(({ id, uuid, title, status, kind, bucket, assignee }) => ({ id, uuid, title, status, kind, bucket, assignee }));
    return { ...context, items };
  }
  const records = reference && scope ? rows : rows.filter(inProject);
  requireInput(records.length === 1, 'No unique record here. Check the project and uuid.');
  return { ...context, project: reference && scope ? records[0].project : project, item: records[0] };
}

function register({ project, team: version, uuid, goal }, scope) {
  requireInput(scope && present(uuid) && present(goal), 'Give a team issue uuid and a one-line goal.');
  const tracker = 'oner:' + uuid;
  const current = read('read', { project, reference: tracker, refresh: true }, scope);
  if (!current.item) return current;
  const root = workspaceRoot();
  const connection = teamConnections(root).get(scope);
  if (connection?.version !== version) return blocked('The workspace changed. Check the connection.');
  const repo = teamRepoKey(process.cwd());
  const team = createTeam(root, repo, connection.name);
  const state = team.view();
  const owner = team.taskProject(state, repo);
  if (!team.teamMode() || connection.scoped(owner.id) !== project || !connection.current()) {
    return blocked('Run in a checkout with Team access to this project.');
  }
  if (current.project !== project && ![...state.values()].some(task =>
    task.project === owner.id && task.tracker === tracker && task.repo.toLowerCase() === repo.toLowerCase())) {
    return blocked('Register the issue in its current project.');
  }
  team.checkProjectText('Task goal', goal);
  const { id, message } = addTask(team, state, repo, owner, { outcome: uuid, tracker, goal });
  if (!message && team.pending().some(op => op.project?.id === id)) team.sync();
  if (!connection.current() || team.taskSyncNotes(id).length || team.view().get(id)?.tracker !== tracker) {
    return { state: 'pending', task: id, error: 'Retry registration when connected, then check workspace.mjs task refresh.' };
  }
  return { state: 'confirmed', task: id, tracker };
}

function delivery(entry) {
  if (entry.error) return blocked(entry.error);
  const { state, uuid, operation, result } = entry;
  return { state, uuid, operation, error: result?.error, conflicts: result?.conflicts,
    ...(state === 'conflict' && { replace: entry.id, replacesOperation: operation }) };
}

function send(body, scope) {
  const { operation, team, project, action } = body;
  const entries = () => projectSubmissions().filter(entry => entry.scope === scope);
  const match = entry => entry.operation === operation && entry.project === project && entry.team === team;
  let entry = action === 'retry' ? entries().find(match) : submitProject(body);
  if (!entry) return blocked('No matching submission in this workspace.');
  if (action !== 'retry') requireInput(entry.status !== 400, entry.error);
  if (action === 'retry' && entry.state === 'blocked') entry = resolveProjectSubmission({ action: 'retry', scope, id: entry.id, operation });
  if (entry.state !== 'pending') return delivery(entry);
  let queue = entries();
  while (entry?.state === 'pending') {
    const first = queue.find(e => e.state === 'pending');
    if (!first) break;
    const result = syncProjectWorkspace(scope, team);
    queue = entries();
    entry = queue.find(match);
    if (!result.more || queue.some(e => e.operation === first.operation && e.state === 'pending')) break;
  }
  return entry ? delivery(entry) : blocked('Submission changed. Review it in Projects.');
}

function write(action, data, scope) {
  const { project, operation, team, writer, uuid } = data;
  const catalog = scope && present(uuid) ? projects(undefined, undefined, uuid, scope) : projects();
  const workspace = catalog.workspaces[scope];
  const target = catalog.projects.find(p => p.id === project);
  if (!target || scope && (!target.shared || workspace.readOnly || team !== workspace.version)) {
    return blocked('Check the project, Team access and connection in oner projects list.');
  }
  if (action === 'identify') {
    requireInput(scope && present(data.name), 'Choose a team project and a display name.');
    const result = projects({ action, project, team, name: data.name });
    return result.error ? blocked(result.error) : { state: 'confirmed', writer: result.writer };
  }
  if (scope && (!writer || writer !== workspace.writer)) return blocked('Check the team writer or set a display name with identify.');
  requireInput(scope || team === undefined && writer === undefined, 'Personal changes cannot include a team or writer.');
  if (action === 'register') return register(data, scope);
  requireInput(requestId(operation), 'Use a lowercase UUID for operation.');
  if (action === 'retry') {
    requireInput(scope, 'Only team changes have a delivery queue.');
    return send({ action, ...data }, scope);
  }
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
    if (data.replace !== undefined || data.replacesOperation !== undefined) {
      requireInput(scope && requestId(data.replace) && requestId(data.replacesOperation), 'Supply both conflict identifiers from a team edit.');
    }
    requireInput(object(data.before) && object(data.changes) && Object.keys(data.changes).length &&
      Object.keys(data.changes).every(key => Object.hasOwn(data.before, key)), 'Supply before and changes for each edited field.');
    if (Object.hasOwn(data.changes, 'project')) {
      requireInput(catalog.projects.some(p => p.id === data.changes.project && p.scope === scope && (!scope || p.shared)),
        'Move records only between writable projects in the same workspace.');
    }
  }
  if (action !== 'create' && !catalog.items.some(item => item.uuid === uuid && filedIn(item, project, scope))) {
    const replay = scope
      ? projectSubmissions().some(e => e.scope === scope && e.operation === operation && e.project === project && e.uuid === uuid)
      : readChanges(workFolder(workspaceRoot())).changes.receipts?.[operation] === submissionDigest(body);
    requireInput(replay, 'No matching record in this project.');
  }
  if (scope) return send(projectWrite(body, target, workspace), scope);
  const result = projects(body);
  if (result.error) return { ...result, state: result.conflicts ? 'conflict' : 'blocked' };
  return { state: 'confirmed', uuid: result.uuid, operation };
}

function run(action) {
  if (action === 'list' && process.argv.length === 4) {
    const catalog = projects();
    return { warning: catalog.warning, allowed, projects: catalog.projects.map(project => {
      const workspace = catalog.workspaces[project.scope];
      if (!workspace) return project;
      return { ...project, team: workspace.version, writer: workspace.writer, people: workspace.people,
        readOnly: !project.shared || workspace.readOnly };
    }) };
  }
  const data = input(action);
  const scope = projectScope(data.project);
  return action === 'search' || action === 'read' ? read(action, data, scope) : write(action, data, scope);
}

const action = process.argv[3];
if (action === '--help') console.log(usage);
else {
  try {
    const result = run(action);
    console.log(JSON.stringify(result));
    if (result.state && result.state !== 'confirmed') process.exitCode = 1;
  } catch (error) {
    const expected = error instanceof InputError || error instanceof TeamRefusal;
    console.log(JSON.stringify(blocked(expected ? error.message : 'Cannot open Projects. Check workspace storage and access.')));
    process.exitCode = error instanceof InputError ? 2 : 1;
  }
}
