// A fake Oner Cloud for tests: OAuth with PKCE, Bearer tokens and the operations agents use.
// Runs as its own process; prints {"port":N} and keeps its state in memory (GET /__state).
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const state = { projects: {}, records: {}, tasks: {}, comments: [], groups: {}, order: {}, standing: {}, teamOrder: {}, places: {}, edited: new Set(), owner: 'm-1', next: [], notes: [], files: {}, operations: new Set(), calls: [], tokens: new Map(), codes: new Map(), refreshes: new Map(), seq: 0 };
const me = { id: 'm-1', name: 'Alex Member', email: 'alex@example.test' };
const sha = (text) => createHash('sha256').update(text).digest('hex');
const refuse = (status, code, message, details) => ({ status, body: { error: { code, message, ...(details ? { details } : {}) } } });
const lower = (value) => String(value).toLowerCase();
const key = (repo) => lower(repo).replace(/^([^/]+):(?:22|80|443)\//, '$1/');
// The sections a project keeps, then those only a document names.
const sections = (p) => [...new Set([...(p.sections ?? []), ...Object.values(state.records).filter((r) => r.project === p.id && ['document', 'reference'].includes(r.kind) && r.bucket !== 'archive' && r.groupTitle).map((r) => r.groupTitle).sort()])];
const detail = (p) => ({ logoUrl: null, members: null, ...p, sections: sections(p), recordPrefix: null });
// As the cloud stores a member list: known ids, each once, always with the member who sets it.
const access = (ids) => (ids === null || ids === undefined ? null : [...new Set([me.id, ...ids])].sort());
// Where the member keeps a project: their own place, else the workspace's group.
const homeOf = (p) => (p.id in state.places ? state.places[p.id] : p.group) ?? null;
// A place that is the workspace's too, or that nobody chose where the workspace has one, is not the member's. In another group it is.
const forget = () => {
  for (const [id, home] of Object.entries(state.places)) if (home === (state.projects[id].group ?? null)) delete state.places[id];
  for (const id of Object.keys(state.order)) {
    if (id in state.places || !(id in state.teamOrder) || !state.standing[id] && state.order[id] !== state.teamOrder[id]) continue;
    delete state.order[id];
    delete state.standing[id];
  }
};
const taskOut = (task) => ({ ...task, history: [] });

const seed = JSON.parse(process.argv[2] ?? '{}');
Object.assign(state.projects, seed.projects ?? {});
Object.assign(state.tasks, seed.tasks ?? {});
Object.assign(state.records, seed.records ?? {});
let resumeRefresh;

// The page's whole snapshot, which Oner Cloud builds in one request for X-Profile (apps/worker/src/oner-app.ts).
function snapshot(origin, q) {
  const scope = sha(origin);
  const team = (id) => `team:${scope}:${id}`;
  const src = (url) => url && { revision: url, src: `/cloud-files/${url.slice('/files/'.length)}` };
  const visible = Object.values(state.projects).filter((p) => !p.members || p.members.includes(me.id));
  const projects = visible.map((p) => ({ id: team(p.id), name: p.name, workspace: 'Oner Cloud', scope, shared: true, logo: src(p.logoUrl) ?? null,
    members: p.members ?? null, ...(p.purpose && { description: p.purpose }), ...(homeOf(p) && { group: team(homeOf(p)) }), teamGroup: p.group ? team(p.group) : null, sections: sections(p),
    ...(Object.keys(p.repos ?? {}).length && { links: Object.entries(p.repos).map(([title, { role, amp }]) => ({ title, url: `https://${title}`, ...(role && { role }), ...(amp && { amp }) })) }),
    ...(p.uses?.length && { related: p.uses.map(team), usesFor: Object.fromEntries(Object.entries(p.usesFor ?? {}).map(([id, note]) => [team(id), note])) }) })).sort((a, b) => a.name.localeCompare(b.name));
  const items = Object.values(state.records).filter((r) => visible.some((p) => p.id === r.project)).map((r) => {
    const open = q.scope === scope && q.item === r.uuid;
    return { ...r, scope, shared: true, project: team(r.project), description: open ? r.description : '', comments: open ? r.comments : [] };
  });
  // An Oner Cloud from before `record` ignores it and answers with the snapshot.
  if (q.record && !state.old) {
    const record = Object.values(state.records).find((r) => [r.uuid, r.id].includes(q.record) && visible.some((p) => p.id === r.project));
    return record ? { body: { item: { uuid: record.uuid, scope, description: record.description, comments: record.comments } } } : refuse(404, 'not_found', 'No such record');
  }
  // Nor does it know `comments`, the start of what was said lately.
  if (q.comments && !state.old) {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const comments = Object.values(state.records).filter((r) => visible.some((p) => p.id === r.project)).flatMap((r) => r.comments.filter((c) => !c.agentActivity && c.createdAt > since)
      .map(({ id, author, client = null, executor = null, body, createdAt }) => ({ record: r.uuid, id, author, client, executor, body: body.slice(0, 400), createdAt })));
    return { body: { scope, comments: comments.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) } };
  }
  const members = [me, { id: 'm-2', name: 'Robin Member' }];
  const workspace = { name: 'Oner Cloud', version: sha(JSON.stringify([scope, me.id])), people: members.map((m) => m.name),
    members: members.map(({ id, name }) => ({ id, name })), memberId: me.id, owner: state.owner, writer: me.name, avatars: me.avatarUrl ? { [me.name]: src(me.avatarUrl) } : {} };
  const places = (order) => Object.fromEntries(Object.entries(order).map(([id, place]) => [team(id), place]));
  return { body: { cloud: 'signed_in', me: me.name, projects, items, workspaces: { [scope]: workspace },
    groups: Object.values(state.groups).map(({ purpose, logoUrl, ...g }) => ({ ...g, ...((g.personal || state.owner === me.id) && { mine: true }), id: team(g.id), scope, shared: true, description: purpose ?? '', logo: src(logoUrl) ?? null })),
    order: places({ ...state.teamOrder, ...state.order }), teamOrder: places(state.teamOrder),
    next: state.next.map((uuid) => ({ uuid, scope })), notes: state.notes.map((note) => ({ ...note, scope })) } };
}

function api(method, url, body, bytes, type, headers, origin) {
  const path = url.pathname;
  const q = Object.fromEntries(url.searchParams);
  let m;
  // Asked for the member's own projects, one that others see too is missing, and so are its records.
  if (headers['x-visible-to'] === 'me') {
    const [, kind, id] = /^\/api\/(projects|records)\/([^/]+)/.exec(path) ?? [];
    const project = state.projects[kind === 'projects' ? id : kind ? state.records[lower(id)]?.project : body?.project];
    if (project && project.members?.length !== 1) return refuse(404, 'not_found', 'No such project');
  }
  if (path === '/api/projects' && method === 'GET' && headers['x-profile'] !== undefined) return snapshot(origin, q);
  if (path === '/api/chats' && method === 'POST' && headers.origin === origin && body.action === 'list') return { body: { rooms: [{ id: 'general', name: 'General' }] } };
  // The page gets these refusals with a reason and plain text, unlike those of the public API.
  if (path === '/api/runs' && method === 'POST' && headers.origin === origin) return state.records[body.record] ? { body: { url: 'https://ampcode.com/threads/T-1', state: 'idle', entries: [], cursor: null, more: false } } :
    { status: 409, body: { status: 409, reason: 'not_connected', error: 'Connect Amp in your account first' } };
  if (path === '/api/me' && method === 'PATCH') {
    if (body.name === 'Robin Member') return refuse(409, 'name_taken', 'Someone else here is already called Robin Member');
    for (const rec of Object.values(state.records)) {
      if (rec.assignee === me.name) rec.assignee = body.name;
      if (rec.createdBy === me.name) rec.createdBy = body.name;
      for (const comment of rec.comments) if (comment.author === me.name) comment.author = body.name;
    }
    me.name = body.name;
    return { body: me };
  }
  if (path === '/api/me/avatar') {
    const file = `${createHash('sha256').update(bytes).digest('hex')}.png`;
    if (method === 'POST') state.files[file] = { type, data: bytes.toString('base64') };
    me.avatarUrl = method === 'POST' ? `/files/${file}` : null;
    return { body: { avatarUrl: me.avatarUrl } };
  }
  if (path === '/api/me') return { body: { ...me, client: 'Oner' } };
  if (path === '/api/members') return { body: { members: [me, { id: 'm-2', name: 'Robin Member', email: 'robin@example.test' }] } };
  if ((m = /^\/api\/next(?:\/([^/]+))?$/.exec(path))) {
    const uuid = m[1] ?? body?.record;
    if (method !== 'GET') state.next = state.next.filter((id) => id !== uuid);
    if (method === 'POST') state.next.splice(body.after === null ? 0 : body.after ? state.next.indexOf(body.after) + 1 : state.next.length, 0, uuid);
    return { body: { next: state.next } };
  }
  if ((m = /^\/api\/notes(?:\/([^/]+))?$/.exec(path))) {
    if (method === 'POST') state.notes.unshift({ id: body.operation, text: body.text, done: false, createdAt: new Date().toISOString() });
    if (method === 'DELETE') state.notes = state.notes.filter((note) => note.id !== m[1]);
    if (method === 'PATCH') Object.assign(state.notes.find((note) => note.id === m[1]), body);
    return { body: { notes: state.notes } };
  }
  if (path === '/api/files' && method === 'POST') {
    const key = `${createHash('sha256').update(bytes).digest('hex')}.${url.searchParams.get('name').split('.').at(-1)}`;
    state.files[key] = { type: type ?? 'application/octet-stream', data: bytes.toString('base64') };
    return { body: { key, url: `/files/${key}`, name: url.searchParams.get('name'), contentType: type, size: bytes.length } };
  }
  // The member's own places, of which only what differs from the workspace's is kept.
  if (path === '/api/order' && method === 'POST') {
    Object.assign(state.places, body.groups);
    // A rank given in a group the project has left since is left out.
    const left = (id) => id in (body.within ?? {}) && body.within[id] !== homeOf(state.projects[id]);
    for (const [id, place] of Object.entries(body.order ?? {})) {
      if (place !== null && left(id)) continue;
      state.order[id] = place;
      if (place === null) delete state.order[id];
      delete state.standing[id];
    }
    for (const [id, place] of Object.entries(body.standing ?? {})) {
      if (left(id)) continue;
      if (!(id in state.order)) state.standing[id] = true;
      state.order[id] = place;
    }
    forget();
    return { body: {} };
  }
  if (path === '/api/order' && method === 'DELETE') {
    state.order = {};
    state.standing = {};
    state.places = {};
    state.groups = Object.fromEntries(Object.entries(state.groups).filter(([, group]) => !group.personal));
    return { body: {} };
  }
  if (path === '/api/order/team' && method === 'POST') {
    if (state.owner !== me.id) return refuse(403, 'forbidden', 'Only the owner of the workspace can set the order for everyone');
    Object.assign(state.teamOrder, body.order);
    for (const id of [...Object.keys(body.order), ...Object.values(body.groups)]) if (state.groups[id]) delete state.groups[id].personal;
    for (const [id, group] of Object.entries(body.groups)) {
      if (!(id in state.places) && group !== (state.projects[id].group ?? null)) { delete state.order[id]; delete state.standing[id]; }
      state.projects[id].group = group;
      delete state.places[id];
    }
    for (const id of Object.keys(body.order)) delete state.order[id];
    forget();
    return { body: {} };
  }
  if (path === '/api/groups' && method === 'POST') {
    const id = `g-${body.operation.replaceAll('-', '')}`;
    state.groups[id] ??= { id, name: body.name, purpose: body.purpose ?? null, rules: {}, personal: true };
    for (const project of body.projects) state.places[project] = id;
    return { body: state.groups[id] };
  }
  if ((m = /^\/api\/groups\/([^/]+)$/.exec(path))) {
    const group = state.groups[m[1]];
    if (!group) return refuse(404, 'not_found', 'No such group');
    if (!group.personal && state.owner !== me.id) return refuse(403, 'forbidden', 'Only the owner of the workspace can change its groups');
    if (body?.rules && group.personal) return refuse(400, 'invalid_input', 'rules: only a group of the workspace has rules');
    if (method === 'DELETE') {
      // The workspace's projects in it take its place for everyone.
      const place = state.teamOrder[m[1]], inside = Object.values(state.projects).filter((p) => p.group === m[1]);
      if (place !== undefined) {
        const rank = (p) => (typeof state.teamOrder[p.id] === 'number' ? state.teamOrder[p.id] : Infinity);
        const steps = [...new Set(inside.map(rank))].sort((a, b) => a - b), places = inside.map((p) => [p.id, steps.indexOf(rank(p))]);
        const step = Math.min(2 ** -20, (place - Math.max(...[...Object.entries(state.teamOrder), ...Object.entries(state.order)].filter(([id, at]) => at < place && !inside.some((p) => p.id === id)).map(([, at]) => at))) / (inside.length + 1));
        for (const [id, i] of places) state.teamOrder[id] = place === 'more' ? place : place - (inside.length - i) * step;
      }
      // A rank given inside it says nothing of the list its projects go to.
      if (!group.personal) for (const p of Object.values(state.projects)) if (homeOf(p) === m[1]) { delete state.order[p.id]; delete state.standing[p.id]; }
      delete state.groups[m[1]];
      delete state.teamOrder[m[1]];
      delete state.order[m[1]];
      state.places = Object.fromEntries(Object.entries(state.places).filter(([, home]) => home !== m[1]));
      for (const project of Object.values(state.projects)) if (project.group === m[1]) project.group = null;
      forget();
    } else Object.assign(group, body, { rules: Object.fromEntries(Object.entries({ ...group.rules, ...body.rules }).filter(([, rule]) => rule)) });
    return { body: group };
  }
  if ((m = /^\/api\/(projects|groups)\/([^/]+)\/logo$/.exec(path))) {
    const key = `${createHash('sha256').update(bytes).digest('hex')}.png`;
    state.files[key] = { type, data: bytes.toString('base64') };
    state[m[1]][m[2]].logoUrl = `/files/${key}`;
    return { body: { logoUrl: `/files/${key}` } };
  }
  if (path === '/api/projects/by-repository') {
    const found = Object.values(state.projects).find((p) => Object.keys(p.repos).some((r) => key(r) === key(q.repository)));
    return found ? { body: detail(found) } : refuse(404, 'not_found', 'No project has this repository');
  }
  if (path === '/api/projects' && method === 'GET') return { body: { projects: Object.values(state.projects).map(({ id, name, purpose, logoUrl = null, members = null }) => ({ id, name, purpose, logoUrl, members })) } };
  if (path === '/api/projects' && method === 'POST') {
    const id = `p-${body.operation.replaceAll('-', '')}`;
    const kept = state.projects[id], asked = access(body.members);
    if (kept && asked && !kept.members?.every((one) => asked.includes(one))) return refuse(409, 'conflict', `${kept.name} is already in Oner Cloud and more people see it now`);
    state.projects[id] ??= { id, name: body.name, purpose: body.purpose ?? null, repos: body.repos ?? {}, uses: [], rules: body.rules ?? {}, members: asked };
    return { body: detail(state.projects[id]) };
  }
  if ((m = /^\/api\/projects\/([^/]+)\/entries$/.exec(path))) {
    const project = state.projects[m[1]], merge = (old, given) => Object.fromEntries(Object.entries({ ...old, ...given }).filter(([, value]) => value !== null));
    if (!project) return refuse(404, 'not_found', 'No such project');
    const uses = merge(Object.fromEntries(project.uses.map((id) => [id, project.usesFor?.[id] ?? ''])), body.uses);
    Object.assign(project, { uses: Object.keys(uses), usesFor: Object.fromEntries(Object.entries(uses).filter(([, note]) => note)), rules: merge(project.rules, body.rules), repos: merge(project.repos, body.repos) });
    return { body: detail(project) };
  }
  if ((m = /^\/api\/projects\/([^/]+)\/sections$/.exec(path)) && method === 'PATCH') {
    const project = state.projects[m[1]], renamed = body.renamed ?? {};
    if (!project) return refuse(404, 'not_found', 'No such project');
    const left = sections(project).filter((name) => !body.sections.includes(name) && !(name in renamed));
    if (left.length) return refuse(409, 'conflict', `The sections changed meanwhile. Include ${left.join(', ')} and try again`);
    project.sections = body.sections;
    for (const r of Object.values(state.records)) if (r.project === project.id && r.groupTitle in renamed) r.groupTitle = renamed[r.groupTitle];
    return { body: detail(project) };
  }
  if ((m = /^\/api\/projects\/([^/]+)\/documents$/.exec(path)) && method === 'PATCH') {
    const unknown = Object.keys(body.places).find((uuid) => state.records[uuid]?.project !== m[1]);
    if (unknown) return refuse(400, 'invalid_input', `places: no document ${unknown} in this project`);
    for (const [uuid, place] of Object.entries(body.places)) state.records[uuid].place = place;
    return { body: { id: m[1], places: body.places } };
  }
  if ((m = /^\/api\/projects\/([^/]+)$/.exec(path))) {
    const project = state.projects[m[1]];
    if (!project) return refuse(404, 'not_found', 'No such project');
    if (method === 'PATCH') Object.assign(project, body, 'members' in body ? { members: access(body.members) } : {});
    return { body: detail(project) };
  }
  if (path === '/api/records' && method === 'GET') {
    let rows = Object.values(state.records).filter((r) => r.project === q.project);
    if (q.query) rows = rows.filter((r) => lower(q.query).split(/\s+/).every((word) => `${r.id} ${r.title}`.toLowerCase().includes(word)));
    if (q.all !== 'true') rows = rows.filter((r) => !['Done', 'Canceled'].includes(r.status));
    return { body: { records: rows } };
  }
  if (path === '/api/records' && method === 'POST') {
    const kept = state.records[body.operation];
    if (body.title === state.at?.title) {
      if (state.at.act === 'stop') return refuse(500, 'stopped', 'Stopped here');
      if (state.at.act === 'share') state.projects[body.project].members = null;
      state.at = undefined;
      if (state.projects[body.project].members === null && headers['x-visible-to'] === 'me') return refuse(404, 'not_found', 'No such project');
    }
    if (kept && kept.createdBy !== me.name) return refuse(409, 'conflict', 'This operation id belongs to another change');
    if (kept && kept.project !== body.project) return refuse(404, 'not_found', 'This record is in another project now');
    if (kept && !state.edited.has(kept.uuid) && ['project', 'title', 'kind'].some((k) => kept[k] !== body[k])) return refuse(409, 'conflict', 'This operation id belongs to another record');
    state.records[body.operation] ??= { uuid: body.operation, id: `ONER-${++state.seq}`, project: body.project, kind: body.kind, title: body.title, createdBy: me.name, groupTitle: body.groupTitle ?? null, visibleTo: body.visibleTo ?? null, place: null, description: body.description ?? '', status: 'To do', bucket: 'work', comments: [], assignee: null, agentActivity: false, archivedAt: null, updatedAt: new Date().toISOString() };
    return { body: state.records[body.operation] };
  }
  if ((m = /^\/api\/records\/([^/]+)\/attachments$/.exec(path))) {
    const rec = state.records[lower(m[1])];
    if (!rec) return refuse(404, 'not_found', 'No such record');
    rec.attachments ??= [];
    if (!rec.attachments.some((a) => a.id === body.operation)) rec.attachments.push({ id: body.operation, name: body.name, url: body.key ? `/files/${body.key}` : body.url });
    return { body: rec.attachments.find((a) => a.id === body.operation) };
  }
  if ((m = /^\/api\/records\/([^/]+)(\/comments(\/import)?)?$/.exec(path))) {
    const rec = Object.values(state.records).find((r) => r.uuid === lower(m[1]) || r.id === m[1]);
    if (!rec) return refuse(404, 'not_found', 'No such record');
    if (m[2]) {
      if (!rec.comments.some((c) => c.id === body.operation)) rec.comments.push({ id: body.operation, author: me.name, client: m[3] ? body.client : null, executor: m[3] ? body.executor ?? null : null, body: body.text, agentActivity: body.agentActivity === true, question: body.question ?? null, answerTo: body.answerTo ?? null, choice: body.choice, createdAt: new Date().toISOString() });
      return { body: rec.comments.find((c) => c.id === body.operation) };
    }
    if (method === 'PATCH') {
      if (state.operations.has(body.operation)) return { body: rec };
      const now = (k) => (k === 'priority' ? rec.priority?.name : rec[k]) ?? null;
      const stale = Object.keys(body.changes).filter((k) => now(k) !== (body.before[k] ?? null));
      if (stale.length) return refuse(409, 'conflict', 'Someone changed this record.', { current: Object.fromEntries(stale.map((k) => [k, now(k)])) });
      state.operations.add(body.operation);
      state.edited.add(rec.uuid);
      const levels = ['Urgent', 'High', 'Medium', 'Low'];
      Object.assign(rec, 'groupTitle' in body.changes || 'project' in body.changes ? { place: null } : {}, body.changes, 'priority' in body.changes ? { priority: body.changes.priority && { value: levels.indexOf(body.changes.priority) + 1, name: body.changes.priority } } : {});
    }
    return { body: rec };
  }
  if (path === '/api/tasks' && method === 'GET') {
    return { body: { tasks: Object.values(state.tasks).filter((t) => !t.archivedAt && (!q.project || t.project === q.project) && (!q.record || lower(t.outcome) === lower(q.record))) } };
  }
  if (path === '/api/tasks' && method === 'POST') {
    // The cloud's recipe: the same outcome and tracker host always give the same id.
    const home = body.tracker?.startsWith('oner:') ? 'oner:' : body.tracker && URL.canParse(body.tracker) ? new URL(body.tracker).host.toLowerCase() : body.tracker;
    const id = `t-${sha(body.outcome && body.tracker ? `${home}\0${lower(body.outcome)}` : lower(body.operation)).slice(0, 24)}`;
    state.created = (state.created ?? 0) + (state.tasks[id] ? 0 : 1);
    state.tasks[id] ??= { id, project: body.project, repo: body.repo, outcome: body.outcome ?? null, tracker: body.tracker ?? null, goal: body.goal, next: null, disposition: 'queued', result: null, executor: null, depends: [], plan: {}, requests: {}, checks: {}, decisions: {}, blockers: {}, closed: null, attempt: null };
    return { body: taskOut(state.tasks[id]) };
  }
  if ((m = /^\/api\/tasks\/([^/]+)(?:\/attempts(?:\/(pause|release|finish))?)?$/.exec(path))) {
    const task = state.tasks[m[1]];
    if (!task) return refuse(404, 'not_found', 'No such technical task');
    const tail = path.endsWith('/attempts') ? 'start' : m[2];
    if (method === 'GET') return { body: taskOut(task) };
    if (!tail) {
      const keys = ['goal', 'next', 'result', 'disposition', 'executor'].filter((k) => body[k] !== undefined);
      const stale = keys.filter((k) => (task[k] ?? null) !== (body.before?.[k] ?? null));
      if (stale.length) return refuse(409, 'conflict', 'Someone changed this task.', { current: Object.fromEntries(stale.map((k) => [k, task[k] ?? null])) });
      for (const k of keys) task[k] = body[k];
      for (const s of ['plan', 'requests', 'checks', 'decisions', 'blockers']) for (const [k, v] of Object.entries(body[s] ?? {})) task[s][k] = v === null ? undefined : { ...task[s][k], ...v };
      return { body: taskOut(task) };
    }
    if (tail === 'start') {
      const id = `a-${body.operation.replaceAll('-', '').slice(0, 24)}`;
      if (task.attempt?.state === 'running') return task.attempt.id === id ? { body: taskOut(task) } : refuse(409, 'held', `${task.attempt.holder} holds this task since ${task.attempt.since}`, { holder: task.attempt.holder });
      task.attempt = { id, state: 'running', since: new Date().toISOString(), executor: body.executor ?? 'Oner', holder: me.name, handoff: null };
      return { body: taskOut(task) };
    }
    if (task.attempt?.state !== 'running') return refuse(409, 'not_running', 'No attempt is running on this task');
    if (tail === 'pause') task.attempt = { ...task.attempt, state: 'paused', handoff: body.handoff ?? null };
    if (tail === 'release') task.attempt = { ...task.attempt, state: 'paused' };
    if (tail === 'finish') { task.closed = { at: new Date().toISOString(), result: body.result ?? task.result, attempt: task.attempt.id }; task.attempt = { ...task.attempt, state: 'done' }; }
    return { body: taskOut(task) };
  }
  return refuse(404, 'not_found', 'Not found');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const raw = bytes.toString();
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/__state') return send(200, { ...state, operations: [...state.operations], tokens: undefined, codes: undefined, refreshes: undefined });
  if (url.pathname === '/__old') { state.old = Boolean(url.searchParams.get('on')); return send(200, {}); }
  // The next creation of a record with this title shares its project first, fails or waits until told otherwise.
  if (url.pathname === '/__at') { state.at = Object.fromEntries(url.searchParams); state.held = false; return send(200, {}); }
  if (url.pathname === '/__record') { const { uuid, ...changes } = JSON.parse(raw); state.records[uuid] = { uuid, ...state.records[uuid], ...changes }; return send(200, {}); }
  if (url.pathname === '/__owner') { state.owner = url.searchParams.get('id'); return send(200, {}); }
  if (url.pathname === '/__revoke') { state.tokens.clear(); state.refreshes.clear(); return send(200, {}); }
  if (url.pathname === '/__resume') { resumeRefresh(); return send(200, {}); }
  if (url.pathname === '/__busy') { state.busy = Boolean(url.searchParams.get('on')); return send(200, {}); }
  if (state.busy) return send(429, { error: { code: 'too_many_requests', message: 'Too many requests from this client. Wait a minute' } });
  const origin = `http://127.0.0.1:${server.address().port}`;
  if (url.pathname === '/.well-known/oauth-authorization-server') return send(200, { authorization_endpoint: `${origin}/oauth/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`, revocation_endpoint: `${origin}/revoke` });
  if (url.pathname === '/revoke') {
    const form = new URLSearchParams(raw);
    if (form.get('client_id') === 'client-1') {
      state.tokens.delete(state.refreshes.get(form.get('token')));
      state.refreshes.delete(form.get('token'));
    }
    return send(200, {});
  }
  if (url.pathname === '/register') return send(201, { client_id: 'client-1', ...JSON.parse(raw) });
  if (url.pathname === '/oauth/authorize') {
    // The browser step: approve at once and send the browser back to the loopback address.
    state.requestedScope = url.searchParams.get('scope');
    const code = `code-${++state.seq}`;
    state.codes.set(code, url.searchParams.get('code_challenge'));
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', url.searchParams.get('state'));
    return send(200, { redirect: back.toString() });
  }
  if (url.pathname === '/token') {
    const form = new URLSearchParams(raw);
    const issue = () => {
      const access = `acc-${++state.seq}`;
      const refresh = `ref-${++state.seq}`;
      state.tokens.set(access, true);
      state.refreshes.set(refresh, access);
      return { access_token: access, token_type: 'Bearer', expires_in: state.expiresIn ?? 3600, refresh_token: refresh };
    };
    if (form.get('grant_type') === 'authorization_code') {
      const challenge = state.codes.get(form.get('code'));
      if (!challenge || sha === undefined || createHash('sha256').update(form.get('code_verifier')).digest('base64url') !== challenge) return send(400, { error: 'invalid_grant', error_description: 'bad code' });
      state.codes.delete(form.get('code'));
      return send(200, issue());
    }
    if (seed.holdRefresh) {
      state.refreshing = true;
      await new Promise(done => { resumeRefresh = done; });
    }
    if (!state.refreshes.delete(form.get('refresh_token'))) return send(400, { error: 'invalid_grant', error_description: 'The refresh token is used or expired' });
    state.refreshCount = (state.refreshCount ?? 0) + 1;
    return send(200, issue());
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/')) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token || !state.tokens.has(token)) return send(401, refuse(401, 'invalid_token', 'The access token is invalid or expired. Sign in again.').body);
    state.calls.push(`${req.method} ${url.pathname}`);
    if (url.pathname.startsWith('/files/')) {
      const file = state.files[url.pathname.slice(7)];
      if (!file) return send(404, refuse(404, 'not_found', 'No such file').body);
      res.writeHead(200, { 'content-type': file.type });
      return res.end(Buffer.from(file.data, 'base64'));
    }
    const json = req.headers['content-type'] === 'application/json';
    while (state.at?.act === 'hold' && url.pathname === '/api/records' && JSON.parse(raw || '{}').title === state.at.title) {
      state.held = true;
      await new Promise(done => setTimeout(done, 5));
    }
    const result = api(req.method, url, json && raw ? JSON.parse(raw) : undefined, bytes, req.headers['content-type'], req.headers, origin);
    if (url.pathname === '/api/projects' && req.headers['x-profile'] !== undefined && !state.old) {
      const tag = `"${sha(JSON.stringify(result.body))}"`;
      res.setHeader('ETag', tag);
      if (req.headers['if-none-match'] === tag) {
        state.unchanged = (state.unchanged ?? 0) + 1;
        return res.writeHead(304).end();
      }
    }
    return send(result.status ?? 200, result.body);
  }
  send(404, {});
});
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: server.address().port })));
