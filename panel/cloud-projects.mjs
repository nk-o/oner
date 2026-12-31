// Team projects in the Oner app: read and written in Oner Cloud as the signed-in member, with
// the client the member signed in with (Oner). Nothing is kept on this computer. Signed out,
// nothing here touches the network.
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { api, CloudRefusal, cloudUrl, fileRequest, login, logout, sessionStatus, signedInMember } from './cloud.mjs';
import { isMedia } from '../ui/project-model.mjs';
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

export const accountRefusal = ({ team }) => sessionStatus() !== 'signed_in' ? signIn : team !== accountVersion(signedInMember()?.id) ? otherAccount : undefined;

// Team projects, records and people for the panel, or why there are none. Oner Cloud builds them
// in one request, as for its own page; reading each project apart cost dozens of requests on
// every refresh of an open page.
const held = {};
export async function cloudProjects({ item, map } = {}) {
  const status = sessionStatus();
  if (status === 'signed_out') return { status };
  if (status === 'expired') return { status, warning: expired };
  try {
    const query = { ...(item && { item, scope: cloudScope() }), ...(map && { map }) };
    const { projects, groups, order, teamOrder, items, workspaces, next, notes, proposals, settled, amp, threads } = await api('GET', '/api/projects', { query, headers: { 'x-profile': 'oner' }, held });
    return { status, projects, groups, order, teamOrder, items, workspaces, next, notes, proposals, settled, amp, threads };
  } catch (error) {
    if (!(error instanceof CloudRefusal)) throw error;
    if (error.code === 'session_expired') return { status: 'expired', warning: expired };
    // An outage or a busy minute keeps what the page last loaded for this account on screen; a refusal does not.
    const outage = error.code === 'offline' || error.status === 429 || error.status >= 500;
    return { status, ...(outage && { unavailable: accountVersion(signedInMember()?.id) }), warning: `Could not load team projects from Oner Cloud: ${error.message}` };
  }
}

// The start of what was said on team records lately, which the snapshot leaves out. An Oner Cloud from before
// `comments` answers with the snapshot, and then there is none.
const heard = {};
export async function cloudComments() {
  if (sessionStatus() !== 'signed_in') return { comments: [] };
  try {
    const { scope, comments = [] } = await api('GET', '/api/projects', { query: { comments: 1 }, headers: { 'x-profile': 'oner' }, held: heard });
    return { scope, comments };
  } catch (error) {
    return refusal(error);
  }
}

// The text and discussion of one team record, which the snapshot leaves out.
export async function cloudRecord(uuid) {
  if (sessionStatus() !== 'signed_in') return;
  const read = async query => (await api('GET', '/api/projects', { query: { ...query, scope: cloudScope() }, headers: { 'x-profile': 'oner' } }));
  try {
    const { item, items } = await read({ record: uuid });
    // An Oner Cloud from before `record` answers with the snapshot, which holds the record's text only when asked with `item`.
    return items ? (await read({ item: uuid })).items.find(i => i.uuid === uuid) : item;
  } catch (error) {
    if (!(error instanceof CloudRefusal)) throw error;
  }
}

export const refusal = error => {
  if (!(error instanceof CloudRefusal)) throw error;
  if (error.code === 'session_expired') return { ...signIn, error: expired.replace('to see team projects', 'to save team changes') };
  if (error.code === 'offline') return { status: 503, reason: 'workspace', error: error.message };
  return { status: error.status ?? 400, reason: error.status === 400 ? 'invalid' : 'workspace', error: error.message };
};

// Chats and conversations with agents never enter the projects snapshot or its cache. Cloud checks the account again against
// the token it actually receives.
export async function cloudTalk(path, body) {
  const refused = accountRefusal(body);
  if (refused) return refused;
  try {
    // Amp gets 20 seconds to start an agent, and its answer must not be lost here.
    return await api('POST', path, { body, headers: { origin: cloudUrl() }, timeoutMs: 30_000 });
  } catch (error) {
    // The page shows the way out beside these: the person's account, and their threads in Amp.
    return { ...refusal(error), ...(['not_connected', 'unclear'].includes(error.code) && { reason: error.code }) };
  }
}

// Sends a logo or an avatar; answers only a refusal.
async function sendImage(path, image) {
  const bytes = decodeImage(image);
  if (!bytes) return { status: 400, reason: 'image', error: 'Choose a PNG up to 1 MiB and 2048 pixels per side.' };
  const response = await fileRequest('POST', path, { headers: { 'content-type': 'image/png' }, body: bytes });
  if (!response.ok) return { status: response.status, reason: 'image', error: (await response.json().catch(() => null))?.error?.message ?? 'Oner Cloud refused the image.' };
}

// One team write from the app. It reaches Oner Cloud or comes back refused; nothing waits here.
export async function cloudWrite(body) {
  if (sessionStatus() !== 'signed_in') return signIn;
  if (body.team !== accountVersion(signedInMember()?.id)) return otherAccount;
  const project = cloudId(body.project);
  const record = encodeURIComponent(body.uuid ?? '');
  const members = body.members === null || Array.isArray(body.members) && body.members.every(present);
  try {
    // What a team project says and which others it uses. A link, a rule or a repository goes with null.
    if (body.action === 'project' && body.id !== undefined) {
      const id = cloudId(body.id), address = `/api/projects/${encodeURIComponent(id ?? '')}`, { name, description, uses, rules, repos } = body;
      const links = Object.entries(uses ?? {}).map(([to, note]) => [cloudId(to), note]);
      if (!id || links.some(([to]) => !to)) return invalid;
      if (name !== undefined || description !== undefined) await api('PATCH', address, { body: { name, purpose: description === undefined ? undefined : present(description) ? description : null } });
      if (uses || rules || repos) await api('PATCH', address + '/entries', { body: { ...(links.length && { uses: Object.fromEntries(links) }), rules, repos } });
      return { id: body.id };
    }
    // The member's own name and avatar, the same in every project.
    if (body.action === 'me') return { name: (await api('PATCH', '/api/me', { body: { name: body.name } })).name };
    if (body.action === 'avatar') {
      if (body.image !== null) return await sendImage('/api/me/avatar?name=avatar.png', body.image) ?? {};
      await api('DELETE', '/api/me/avatar');
      return {};
    }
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
    if (body.action === 'map') {
      if (!project) return invalid;
      await api('PATCH', `/api/projects/${encodeURIComponent(project)}/map`, { body: { parts: body.parts, before: body.before } });
      return { id: body.project };
    }
    if (body.action === 'decide') {
      const { accept, reject, reopen, undo } = body;
      return await api('POST', '/api/proposals/decide', { body: { accept, reject, reopen, undo } });
    }
    // The sections of a project's documents in order, and where the documents of each one left out go.
    if (body.action === 'sections') {
      if (!project) return invalid;
      await api('PATCH', `/api/projects/${encodeURIComponent(project)}/sections`, { body: { sections: body.sections, renamed: body.renamed, before: body.before } });
      return { id: body.project };
    }
    // Where documents stand in their section, by uuid.
    if (body.action === 'documents') {
      if (!project) return invalid;
      await api('PATCH', `/api/projects/${encodeURIComponent(project)}/documents`, { body: { places: body.places, before: body.before } });
      return { id: body.project };
    }
    // The person's own order of team projects and groups. The owner makes it everyone's with `share`, and
    // `reset` goes back to that one. `standing` holds the places of those the person did not move,
    // `within` the group each rank of a project was given in.
    if (body.action === 'order') {
      if (body.reset) {
        await api('DELETE', '/api/order');
        return {};
      }
      const [places, still] = [body.order, body.standing].map(given => Object.entries(given ?? {}).map(([id, place]) => [cloudId(id), place]));
      const homes = Object.entries((body.share ? body.groups : body.within) ?? {}).map(([id, group]) => [cloudId(id), group && cloudId(group)]);
      if (!places.length && !still.length || [...places, ...still].some(([id]) => !id) || homes.some(([id, group]) => !id || group === undefined)) return invalid;
      const order = Object.fromEntries(places);
      if (body.share) await api('POST', '/api/order/team', { body: { order, groups: Object.fromEntries(homes) } });
      else await api('POST', '/api/order', { body: { order, standing: Object.fromEntries(still), within: Object.fromEntries(homes) } });
      return {};
    }
    // A group of team projects: made with them, changed, or deleted.
    if (body.action === 'group') {
      const { operation, name, description: purpose, rules } = body;
      if (body.id === undefined) {
        const created = await api('POST', '/api/groups', { body: { operation, name, purpose, projects: (body.projects ?? []).map(id => cloudId(id) ?? '') } });
        return { id: teamId(created.id) };
      }
      const group = cloudId(body.id);
      if (!group) return invalid;
      const address = `/api/groups/${encodeURIComponent(group)}`;
      if (body.remove) await api('DELETE', address);
      else await api('PATCH', address, { body: { name, purpose, rules } });
      return { id: body.id };
    }
    // Into a group in the person's own list, or out of one with null.
    if (body.action === 'regroup') {
      const group = body.group === null ? null : cloudId(body.group);
      if (!project || group === undefined) return invalid;
      await api('POST', '/api/order', { body: { groups: { [project]: group } } });
      return { id: body.project };
    }
    if (body.action === 'next') {
      if (!present(body.uuid)) return invalid;
      if (body.remove) await api('DELETE', `/api/next/${record}`);
      else await api('POST', '/api/next', { body: { record: body.uuid, after: body.after } });
      return { uuid: body.uuid };
    }
    if (body.action === 'note') {
      if (!present(body.id)) return invalid;
      const note = `/api/notes/${encodeURIComponent(body.id)}`;
      if (body.remove) await api('DELETE', note, body.before === undefined ? undefined : { body: { before: body.before } });
      else if (body.add) await api('POST', '/api/notes', { body: { operation: body.id, text: body.text, done: body.done, createdAt: body.createdAt } });
      else await api('PATCH', note, { body: { text: body.text, done: body.done, before: body.before } });
      return { id: body.id };
    }
  } catch (error) {
    return refusal(error);
  }
  const group = body.action === 'logo' ? cloudId(body.group) : undefined;
  if (!(project || group) || !present(body.uuid)) return invalid;
  try {
    if (body.action === 'create') {
      await api('POST', '/api/records', { body: { operation: body.uuid, project, title: body.title, description: body.description ?? '', kind: body.kind, parts: body.parts,
        ...(present(body.parentId) && { parentId: body.parentId }), ...(present(body.groupTitle) && { groupTitle: body.groupTitle }), ...(body.visibleTo === 'me' && { visibleTo: 'me' }) } });
      return { uuid: body.uuid };
    }
    if (body.action === 'comment') {
      if (!present(body.text) || !present(body.id)) return invalid;
      await api('POST', `/api/records/${record}/comments`, { body: { operation: body.id, text: body.text, answerTo: body.answerTo, choice: body.choice } });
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
      return await sendImage(`/api/${group ? 'groups' : 'projects'}/${encodeURIComponent(group ?? project)}/logo?name=logo.png`, body.image) ??
        { uuid: body.uuid, state: 'confirmed' };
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

// A team project's repositories, rules and open tasks, for its details.
export async function cloudWorkspace(project) {
  if (sessionStatus() !== 'signed_in') return null;
  try {
    const [p, { tasks }] = await Promise.all([api('GET', `/api/projects/${encodeURIComponent(project)}`), api('GET', '/api/tasks', { query: { project } })]);
    return {
      purpose: p.purpose ?? '', repos: Object.entries(p.repos).map(([repo, { role, amp }]) => ({ repo, role: role ?? '', ...(amp && { amp }) })),
      rules: Object.entries(p.rules).map(([key, rule]) => ({ key, ...rule, mandatory: Boolean(rule.mandatory) })),
      tasks: tasks.filter(task => !task.closed).map(({ repo, goal, next, disposition, attempt }) => ({ repo, goal, next: next ?? undefined,
        status: !attempt || attempt.state === 'done' ? disposition ?? 'queued' : attempt.state })),
    };
  } catch (error) {
    if (!(error instanceof CloudRefusal)) throw error;
    return null;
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
