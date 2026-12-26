// Moves a personal project to Oner Cloud: a new project only the member sees, with its records,
// comments, files, logo and places in Next and in the list of projects. Every write carries an id derived from the local one, so a move that
// stopped halfway resumes where it stopped. The local copy stays in local.json, hidden.
import { createHash } from 'node:crypto';
import { api, CloudRefusal, fileRequest, sessionStatus, signedInMember } from './cloud.mjs';
import { accountVersion, cloudScope, refusal, teamId } from './cloud-projects.mjs';
import { homeBucket, isMedia, kinds, priorityLevel, statuses } from '../ui/project-model.mjs';
import { projectImage } from './project-images.mjs';
import { mediaTypes } from './project-media.mjs';
import { localProject, markMoved, mediaBytes, projects } from './projects.mjs';
import { present } from './project-storage.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// The same parts always give the same UUID, so a retried move writes each thing once.
function derived(...parts) {
  const h = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
// Local fields admit any text; Oner Cloud's limits are stricter, so a long value is shortened.
const cut = (value, max) => typeof value === 'string' && value.trim() ? value.slice(0, max) : null;
// What a move sends of a project's records, to notice a change made while it ran.
const fingerprint = ({ items, projects }, project) => JSON.stringify([projects.find(p => p.id === project)?.sections, items.filter(item => item.project === project)
  .map(({ uuid, updatedAt, groupTitle, place, comments, attachments }) => [uuid, updatedAt, groupTitle, place, comments.length, attachments?.length ?? 0])]);
const sectionName = value => cut(value, 200)?.trim() ?? null;
const personalMedia = /\/project-media\/personal\/([a-f0-9]{64}\.(?:png|jpg|webp|gif|mp4|webm|mov))/g;

async function upload(name) {
  const bytes = await mediaBytes(name);
  if (!bytes) return;
  const response = await fileRequest('POST', `/api/files?name=${name}`, { headers: { 'content-type': mediaTypes[name.split('.')[1]] }, body: bytes, timeoutMs: 120_000 });
  const result = await response.json().catch(() => null);
  if (!response.ok || !isMedia(result?.key)) throw new CloudRefusal(result?.error?.message ?? 'Oner Cloud refused a file.', { status: response.status });
  return result.key;
}

export async function moveProject(body) {
  if (sessionStatus() !== 'signed_in') return { status: 401, reason: 'session', error: 'Sign in to Oner Cloud in Settings → Oner Cloud to move a project.' };
  const member = signedInMember();
  if (body.team !== accountVersion(member?.id)) return { status: 409, reason: 'workspace', error: 'Another Oner Cloud account signed in meanwhile. Reload to move as that account.' };
  const local = projects();
  const project = local.projects.find(p => p.id === body.project);
  if (!project || !(project.id === 'personal' || localProject(project.id))) return { status: 404, reason: 'missing', error: 'Project unavailable. Reload the page.' };
  const scope = cloudScope();
  const own = (...parts) => derived('move', scope, member.id, project.id, ...parts);
  const files = new Map();
  const relink = async text => {
    for (const [, name] of text.matchAll(personalMedia)) if (!files.has(name)) files.set(name, await upload(name));
    return text.replace(personalMedia, (link, name) => files.get(name) ? `/project-media/team/${scope}/${files.get(name)}` : link);
  };
  try {
    const me = await api('GET', '/api/me');
    const before = fingerprint(local, project.id);
    const cloud = await api('POST', '/api/projects', { body: { operation: own(), name: project.name.slice(0, 200),
      purpose: cut(await relink(project.description ?? ''), 5000), rules: project.rules, members: [] } });
    // A repository another team project has already stays with that one.
    for (const { title, role } of project.links ?? []) await api('PATCH', `/api/projects/${encodeURIComponent(cloud.id)}/entries`, { body: { repos: { [title]: { role } } } }).catch(error => {
      if (!(error instanceof CloudRefusal) || error.status !== 409) throw error;
    });
    const logo = project.logo?.src && projectImage(project.logo.src.slice('/project-images/'.length));
    if (logo && !cloud.logoUrl) {
      const response = await fileRequest('POST', `/api/projects/${encodeURIComponent(cloud.id)}/logo?name=logo.png`, { headers: { 'content-type': 'image/png' }, body: logo });
      if (!response.ok) throw new CloudRefusal((await response.json().catch(() => null))?.error?.message ?? 'Oner Cloud refused the logo.', { status: response.status });
    }
    const sections = [...new Set(project.sections.map(sectionName))];
    // A move that stopped before may have left sections there that are gone here since. Each document
    // then names its own again, also an archived one.
    const renamed = Object.fromEntries((cloud.sections ?? []).filter(name => !sections.includes(name)).map(name => [name, null]));
    if (cloud.sections) await api('PATCH', `/api/projects/${encodeURIComponent(cloud.id)}/sections`, { body: { sections, renamed } });
    // Agent activity is a log of local runs; Oner Cloud has no field to mark it, so it stays here.
    const records = local.items.filter(item => item.project === project.id && !item.agentActivity)
      .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
    const moved = new Map(), places = {};
    for (const item of records) {
      const kind = kinds.includes(item.kind) ? item.kind : 'task';
      const fields = { project: cloud.id, title: item.title.slice(0, 500), description: (await relink(item.description ?? '')).slice(0, 200_000), kind };
      let id = uuid.test(item.uuid) ? item.uuid : own('record', item.uuid);
      let created = await api('POST', '/api/records', { body: { operation: id, ...fields } }).catch(error => {
        if (error instanceof CloudRefusal && error.status === 404) return null;
        throw error;
      });
      // A personal copy of a team record shares its uuid, so the moved one takes another.
      if (created?.project !== cloud.id) {
        id = own('record', item.uuid);
        created = await api('POST', '/api/records', { body: { operation: id, ...fields } });
      }
      moved.set(item.uuid, id);
      const target = {
        // A retry after the record changed here sends its text again, which create leaves as it was.
        title: fields.title, description: fields.description, kind,
        status: statuses.includes(item.status) ? item.status : 'To do',
        bucket: item.archivedAt ? 'archive' : ['work', 'review', 'library'].includes(item.bucket) ? item.bucket : homeBucket(item.kind),
        // Only this member sees the project, so only they can take its work.
        assignee: item.assignee && item.assignee === local.me ? me.name : null,
        executor: cut(item.executor, 200), plan: cut(item.plan, 200), priority: priorityLevel(item.priority),
        // An Oner Cloud from before sections refuses the field.
        ...(cloud.sections && { groupTitle: sectionName(item.groupTitle) }),
      };
      // The cloud returns priority as { value, name } and takes the name in before.
      const was = key => key === 'priority' ? priorityLevel(created.priority) : created[key] ?? null;
      const changes = Object.fromEntries(Object.entries(target).filter(([key, value]) => value !== was(key)));
      if (Object.keys(changes).length) {
        const before = Object.fromEntries(Object.keys(changes).map(key => [key, was(key)]));
        await api('PATCH', `/api/records/${id}`, { body: { operation: own('edit', item.uuid, changes), before, changes } });
      }
      // An Oner Cloud from before places names none.
      if (item.place != null && created.place !== undefined) places[id] = item.place;
      for (const [index, comment] of item.comments.entries()) {
        if (!present(comment.body)) continue;
        // The app writes as the person; only an import keeps the agent that wrote a comment for them.
        const client = cut(comment.client, 200);
        await api('POST', `/api/records/${id}/comments${client ? '/import' : ''}`, { body: { operation: own('comment', item.uuid, comment.id ?? index), text: await relink(comment.body),
          ...(client && { client, executor: cut(comment.executor, 200) ?? undefined }),
          ...(comment.agentActivity && { agentActivity: true }), question: comment.question,
          ...(comment.answerTo && { answerTo: own('comment', item.uuid, comment.answerTo) }) } });
      }
      for (const file of item.attachments ?? []) {
        const key = file.localFile && (files.get(file.localFile) ?? await upload(file.localFile));
        const link = !key && /^https?:\/\//.test(file.url ?? '') ? file.url : undefined;
        if (!key && !link) continue;
        await api('POST', `/api/records/${id}/attachments`, { body: { operation: own('attach', item.uuid, file.localFile ?? file.url, file.title), name: file.title || 'File', ...(key ? { key } : { url: link }) } });
      }
    }
    if (Object.keys(places).length) await api('PATCH', `/api/projects/${encodeURIComponent(cloud.id)}/documents`, { body: { places } });
    for (const { uuid } of local.next) if (moved.has(uuid)) await api('POST', '/api/next', { body: { record: moved.get(uuid) } });
    const place = projects().order[project.id];
    if (place !== undefined) await api('POST', '/api/order', { body: { order: { [cloud.id]: place } } });
    // Last, with no request after it: a record changed in another tab meanwhile would hide here without its change in the cloud.
    const now = projects();
    if (fingerprint(now, project.id) !== before) {
      return { status: 409, reason: 'conflict', error: 'This project changed during the move. Move it again to send the changes.' };
    }
    const left = now.items.filter(item => item.project === project.id).map(item => item.uuid);
    if (!markMoved(project.id, teamId(cloud.id), left)) {
      return { status: 409, error: 'Changed in another tab. Reload and move the project again.' };
    }
    return { id: teamId(cloud.id), records: records.length };
  } catch (error) {
    return refusal(error);
  }
}
