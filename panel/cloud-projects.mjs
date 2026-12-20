// Team projects in the Oner app: read and written in Oner Cloud as the signed-in member, with
// the client the member signed in with (Oner). Nothing is kept on this computer. Signed out,
// nothing here touches the network.
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { api, CloudRefusal, cloudUrl, fileRequest, login, logout, sessionStatus, signedInMember } from './cloud.mjs';
import { isMedia } from '../ui/project-model.mjs';
import { fileRecords } from './project-archive.mjs';
import { decodeImage } from './project-images.mjs';
import { mediaExtension, unsupported } from './project-media.mjs';
import { present } from './project-storage.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
// The app addresses team data as team:<scope>:<project id>, the scope naming the cloud.
export const cloudScope = () => sha(cloudUrl());
export const teamId = id => `team:${cloudScope()}:${id}`;
const cloudId = id => typeof id === 'string' && id.startsWith(`team:${cloudScope()}:`) ? id.split(':').at(-1) : undefined;
const fileKey = /^[a-f0-9]{64}(?:\.[a-z0-9]{1,8})?$/;
const expired = 'Your Oner Cloud session expired. Sign in again in Settings → Oner Cloud to see team projects.';
const signIn = { status: 401, reason: 'session', error: 'Sign in to Oner Cloud in Settings → Oner Cloud to save team changes.' };
const invalid = { status: 400, reason: 'invalid', error: 'Invalid field.' };
// Names the account a page was loaded for, so its writes never go out as another account.
export const accountVersion = id => sha(JSON.stringify([cloudScope(), id]));
const otherAccount = { status: 409, reason: 'workspace', error: 'Another Oner Cloud account signed in meanwhile. Reload to save as that account.' };

// A technical task's state in one line, as Oner Cloud's own page words it.
function taskStatus({ attempt, closed, disposition }) {
  if (closed) return `done${closed.attempt ? '' : ' without a recorded attempt'}`;
  if (!attempt || attempt.state === 'done') return disposition ?? 'queued';
  const who = attempt.executor ? ` by ${attempt.executor}` : '';
  if (attempt.state === 'running') return `running, attempt ${attempt.id}${who}${attempt.holder ? ` (${attempt.holder})` : ''} since ${attempt.since}`;
  if (attempt.state === 'paused') {
    const { handoff } = attempt;
    return `paused, attempt ${attempt.id}${who}${handoff ? `, handed over at ${handoff.commit.slice(0, 12)} on ${handoff.branch}` : ', no code handed over'}`;
  }
  return `${attempt.state}, attempt ${attempt.id}${who}`;
}

function repositoryLink(title, role) {
  if (!/^[\w.-]+(?::\d+)?(?:\/[\w.+-]+)+$/.test(title) || title.split('/').some(part => part === '.' || part === '..')) return [];
  const url = `https://${title}`;
  return URL.canParse(url) ? [{ title, url, ...(present(role) && { role }) }] : [];
}

const fileSrc = url => {
  const key = /^\/files\/(.+)$/.exec(url ?? '')?.[1];
  return key && fileKey.test(key) ? '/cloud-files/' + key : undefined;
};

function recordItem(record, scope) {
  return {
    ...record, scope, shared: true, project: teamId(record.project), description: record.description ?? '',
    comments: (record.comments ?? []).map(({ id, author, body, agentActivity, createdAt }) => ({ id, author: author ?? 'Unknown', body, agentActivity, createdAt })),
    relatedProjects: record.relatedProjects?.map(teamId),
    attachments: record.attachments?.map(({ name, url }) => {
      const key = /^\/files\/(.+)$/.exec(url)?.[1];
      return isMedia(key) ? { title: name, localFile: key } : { title: name, url: fileSrc(url) ?? url };
    }),
  };
}

// Team projects, records and people for the panel, or why there are none.
export async function cloudProjects({ item, activity } = {}) {
  const status = sessionStatus();
  if (status === 'signed_out') return { status };
  if (status === 'expired') return { status, warning: expired };
  const scope = cloudScope();
  try {
    const [me, { members }, { projects: list }] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/members'), api('GET', '/api/projects')]);
    const read = await Promise.all(list.map(({ id }) => Promise.all([
      api('GET', `/api/projects/${encodeURIComponent(id)}`),
      api('GET', '/api/records', { query: { project: id, all: 'true' } }),
    ])));
    const known = new Set(list.map(({ id }) => id));
    const projects = read.map(([p]) => {
      const links = Object.entries(p.repos).flatMap(([key, { role }]) => repositoryLink(key, role));
      const related = p.uses.filter(id => known.has(id) && id !== p.id).map(teamId);
      return { id: teamId(p.id), name: p.name, workspace: 'Oner Cloud', scope, shared: true,
        logo: p.logoUrl ? { revision: p.logoUrl, src: fileSrc(p.logoUrl) } : null, members: p.members,
        ...(present(p.purpose) && { description: p.purpose }), ...(links.length && { links }), ...(related.length && { related }) };
    }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const records = read.flatMap(([, { records }]) => records);
    // A search returns records without their text and discussion, so the open record is read whole.
    if (item && records.some(record => record.uuid === item)) {
      const full = await api('GET', `/api/records/${encodeURIComponent(item)}`);
      records.splice(records.findIndex(record => record.uuid === item), 1, full);
    }
    const selected = cloudId(activity);
    if (selected && known.has(selected)) {
      const { tasks } = await api('GET', '/api/tasks', { query: { project: selected } });
      projects.find(p => p.id === activity).tasks = tasks.filter(task => !task.closed && present(task.goal))
        .map(task => ({ title: task.goal, status: taskStatus(task).split(',')[0] }));
    }
    const workspace = { name: 'Oner Cloud', version: accountVersion(me.id), people: members.map(m => m.name),
      members: members.map(({ id, name }) => ({ id, name })), memberId: me.id, writer: me.name, avatars: {} };
    return { status, projects, items: fileRecords(records.map(record => recordItem(record, scope))), workspaces: { [scope]: workspace } };
  } catch (error) {
    if (!(error instanceof CloudRefusal)) throw error;
    if (error.code === 'session_expired') return { status: 'expired', warning: expired };
    // An outage keeps what the page last loaded for this account on screen; a refusal does not.
    const outage = error.code === 'offline' || error.status >= 500;
    return { status, ...(outage && { unavailable: accountVersion(signedInMember()?.id) }), warning: `Could not load team projects from Oner Cloud: ${error.message}` };
  }
}

export const refusal = error => {
  if (!(error instanceof CloudRefusal)) throw error;
  if (error.code === 'session_expired') return { ...signIn, error: expired.replace('to see team projects', 'to save team changes') };
  if (error.code === 'offline') return { status: 503, reason: 'workspace', error: error.message };
  return { status: error.status ?? 400, reason: error.status === 400 ? 'invalid' : 'workspace', error: error.message };
};

// One team write from the app. It reaches Oner Cloud or comes back refused; nothing waits here.
export async function cloudWrite(body) {
  if (sessionStatus() !== 'signed_in') return signIn;
  if (body.team !== accountVersion(signedInMember()?.id)) return otherAccount;
  const project = cloudId(body.project);
  const record = encodeURIComponent(body.uuid ?? '');
  const members = body.members === null || Array.isArray(body.members) && body.members.every(present);
  try {
    // A new project, and who may see it: ids of members, or null for the whole workspace.
    if (body.action === 'project') {
      if (!members) return invalid;
      const created = await api('POST', '/api/projects', { body: { operation: body.operation, name: body.name,
        purpose: present(body.description) ? body.description : null, members: body.members } });
      return { id: teamId(created.id) };
    }
    if (body.action === 'access') {
      if (!project || !members) return invalid;
      await api('PATCH', `/api/projects/${encodeURIComponent(project)}`, { body: { members: body.members } });
      return { id: body.project };
    }
  } catch (error) {
    return refusal(error);
  }
  if (!project || !present(body.uuid)) return invalid;
  try {
    if (body.action === 'create') {
      await api('POST', '/api/records', { body: { operation: body.uuid, project, title: body.title, description: body.description ?? '', kind: body.kind,
        ...(present(body.parentId) && { parentId: body.parentId }) } });
      return { uuid: body.uuid };
    }
    if (body.action === 'comment') {
      if (!present(body.text) || !present(body.id)) return invalid;
      await api('POST', `/api/records/${record}/comments`, { body: { operation: body.id, text: body.text } });
      return { uuid: body.uuid, state: 'confirmed' };
    }
    if (body.action === 'edit') {
      const ids = values => Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [key, key === 'project' ? cloudId(value) ?? value : value]));
      try {
        await api('PATCH', `/api/records/${record}`, { body: { operation: body.operation ?? randomUUID(), before: ids(body.before), changes: ids(body.changes) } });
      } catch (error) {
        const current = error.status === 409 && error.details?.current;
        if (!current) throw error;
        const conflicts = Object.fromEntries(Object.entries(current).map(([key, value]) => [key, key === 'project' && value ? teamId(value) : value]));
        return { status: 409, reason: 'conflict', conflicts,
          error: `Someone changed ${Object.entries(conflicts).map(([key, value]) => `${key} to “${value ?? 'none'}”`).join(', ')} meanwhile. Save again to replace it with yours.` };
      }
      return { uuid: body.uuid, state: 'confirmed' };
    }
    if (body.action === 'logo') {
      if (body.image === null) return { status: 400, reason: 'image', error: 'Oner Cloud keeps a team logo until another one replaces it.' };
      const bytes = decodeImage(body.image);
      if (!bytes) return { status: 400, reason: 'image', error: 'Choose a PNG up to 1 MiB and 2048 pixels per side.' };
      const response = await fileRequest('POST', `/api/projects/${encodeURIComponent(project)}/logo?name=logo.png`, { headers: { 'content-type': 'image/png' }, body: bytes });
      if (!response.ok) return { status: response.status, reason: 'image', error: (await response.json().catch(() => null))?.error?.message ?? 'Oner Cloud refused the logo.' };
      return { uuid: body.uuid, state: 'confirmed' };
    }
    return invalid;
  } catch (error) {
    return refusal(error);
  }
}

// A file added to a team record's text: uploaded to Oner Cloud at once and linked by its key.
export async function cloudUpload(type, bytes, team) {
  const ext = mediaExtension(type, bytes);
  if (!ext) return unsupported;
  if (sessionStatus() !== 'signed_in') return signIn;
  if (team !== accountVersion(signedInMember()?.id)) return otherAccount;
  try {
    const response = await fileRequest('POST', `/api/files?name=upload.${ext}`, { headers: { 'content-type': type }, body: bytes, timeoutMs: 120_000 });
    const result = await response.json().catch(() => null);
    if (!response.ok || !isMedia(result?.key)) return { status: response.status === 413 ? 413 : 502, error: result?.error?.message ?? 'Oner Cloud refused the file.' };
    return { href: `/project-media/team/${cloudScope()}/${result.key}` };
  } catch (error) {
    return refusal(error);
  }
}

// Streams a team file or logo from Oner Cloud. False when it cannot.
export async function cloudFile(key, range, res) {
  if (!fileKey.test(key) || sessionStatus() !== 'signed_in') return false;
  let response;
  try {
    response = await fileRequest('GET', `/files/${key}`, { headers: range ? { range } : {}, stream: true });
  } catch (error) {
    if (error instanceof CloudRefusal) return false;
    throw error;
  }
  if (![200, 206].includes(response.status) || !response.body) return false;
  // A teammate's file must never run as a page of this panel, which can change this computer.
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "sandbox; default-src 'none'" };
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition']) {
    if (response.headers.has(name)) headers[name] = response.headers.get(name);
  }
  if (!/^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm|quicktime))(;|$)/.test(headers['content-type'] ?? '')) {
    headers['content-type'] = 'application/octet-stream';
    headers['content-disposition'] = 'attachment';
  }
  res.writeHead(response.status, headers);
  await pipeline(Readable.fromWeb(response.body), res);
  return true;
}

// Team projects with their repositories, rules and open tasks, for a team project's details.
export async function cloudWorkspace(project) {
  if (sessionStatus() !== 'signed_in') return null;
  try {
    if (project) {
      const [p, { tasks }] = await Promise.all([api('GET', `/api/projects/${encodeURIComponent(project)}`), api('GET', '/api/tasks', { query: { project } })]);
      return {
        purpose: p.purpose ?? '', repos: Object.entries(p.repos).map(([repo, { role }]) => ({ repo, role: role ?? '' })),
        rules: Object.values(p.rules).map(({ text, mandatory, when, roles }) => ({ text, mandatory: Boolean(mandatory), when, roles })),
        tasks: tasks.filter(task => !task.closed).map(task => ({ repo: task.repo, goal: task.goal, next: task.next ?? undefined, status: taskStatus(task).split(',')[0] })),
      };
    }
    const { projects } = await api('GET', '/api/projects');
    return { projects: projects.map(({ id, name }) => ({ id, name, key: teamId(id) })) };
  } catch (error) {
    if (!(error instanceof CloudRefusal)) throw error;
    return { error: error.code === 'session_expired' ? expired : error.message };
  }
}

// Sign-in from Settings: the same browser sign-in as `oner login`. One runs at a time.
let signing = null;
export function cloudStatus() {
  const status = sessionStatus();
  return { status, address: cloudUrl(), member: status === 'signed_in' ? signedInMember() : null,
    ...(signing && { signing: { url: signing.url, error: signing.error } }) };
}

export async function cloudAction({ action }) {
  if (action === 'logout') {
    logout();
    signing = null;
    return cloudStatus();
  }
  if (action !== 'login') return { error: 'Choose sign in or sign out.' };
  if (!signing || signing.error) {
    const current = signing = {};
    await new Promise(ready => {
      login({ log: line => { current.url = line.split('\n').at(-1); ready(); } }).then(() => {
        if (signing === current) signing = null;
      }, error => {
        current.error = error.message.replace(/ ?Run `oner login`[^.]*\./, '').trim() || 'Sign-in did not finish.';
        ready();
      });
    });
  }
  return cloudStatus();
}
