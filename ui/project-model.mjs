export const kinds = ['task', 'bug', 'idea', 'document', 'reference'];
export const buckets = { work: 'Work', review: 'To sort', library: 'Library', archive: 'Archive' };
export const statuses = ['Backlog', 'To do', 'In progress', 'In review', 'Needs decision', 'Paused', 'Done', 'Canceled', 'Duplicate'];
export const isDocument = kind => kind === 'document' || kind === 'reference';
export const homeBucket = kind => isDocument(kind) ? 'library' : 'work';
export const closed = item =>
  ['completed', 'duplicate', 'canceled'].includes(item.statusType) || ['Done', 'Canceled', 'Duplicate'].includes(item.status);
export const isMedia = name => typeof name === 'string' && /^[a-f0-9]{64}\.(png|jpg|webp|gif|mp4|webm|mov)$/.test(name);

export function recordParams(item, shared = item.localCopy) {
  return { item: item.uuid, ...(item.scope && { scope: item.scope }), ...(shared && { shared: '1' }) };
}

export function itemFor(items, uuid, scope) {
  return items.find(item => item.uuid === uuid && (item.scope ?? null) === (scope ?? null));
}

export function relatedItem(items, id, source) {
  const matches = items.filter(item => item.id === id && (item.scope ?? null) === (source.scope ?? null));
  if (matches.length === 1) return matches[0];
  const project = matches.filter(item => item.project === source.project);
  return project.length === 1 ? project[0] : undefined;
}

// A refusal saved before the panel stored reasons has only its sentence. Drop this table
// once no journal or browser queue can still hold one.
const sentences = {
  'Invalid field.': 'invalid',
  'Choose an assignee from People.': 'assignee',
  'Workspace or access changed. Check the project before sharing.': 'access',
  'A file changed before delivery. Add it again before sharing.': 'file',
  'A file is unavailable for this record. Add it again before sharing.': 'file',
  'This file belongs to a different destination. Add it to the team record again.': 'file',
  'Choose a PNG up to 1 MiB and 2048 pixels per side.': 'image',
  'This image changed. Check the latest version before replacing it.': 'image',
  'Workspace approval changed. Changes stayed local.': 'workspace',
  'The file transfer timed out. Check the connection and retry this change.': 'workspace',
};

export function refusalReason({ reason = '', status = 0, error = '' }, changes) {
  if (reason) return reason;
  if (changes && Object.hasOwn(changes, 'status') && !statuses.includes(changes.status)) return 'status';
  return sentences[error] ?? (status === 400 || status === 413 ? 'invalid' : 'workspace');
}

export const sharedDestination = target => Boolean(target?.scope && !target.teamCopy);

export function composerDraftVersion(target, workspace, draft) {
  if (target && !target.scope) return;
  return draft ? draft.version : workspace?.version;
}

export function projectWrite(body, target, workspace) {
  if (sharedDestination(target)) {
    if (!target.shared || target.readOnly || !workspace?.version || workspace.readOnly) {
      throw new Error('Refresh before sharing with this workspace.');
    }
    return { ...body, team: workspace.version, project: target.project ?? target.id, writer: workspace.writer };
  }
  return target?.scope && body.action !== 'create' ? { ...body, scope: target.scope } : body;
}

export function mediaPath(item, file, mediaScope) {
  if (!isMedia(file)) return;
  const scope = item.scope ?? mediaScope;
  if (!scope) return '/project-media/personal/' + file;
  if (/^[a-f0-9]{64}$/.test(scope)) return '/project-media/team/' + scope + '/' + file;
}

export function contentLink(href, item) {
  if (typeof href !== 'string') return;
  if (/^https?:\/\//i.test(href)) return href;
  if (!href.startsWith('/') || href.startsWith('//') || !URL.canParse(href, 'http://localhost')) return;
  const url = new URL(href, 'http://localhost');
  if (url.pathname === '/projects') {
    const params = url.searchParams;
    if (item.scope) {
      if (params.has('item') && !params.has('scope')) params.set('scope', item.scope);
      const project = params.get('project');
      if (/^p-[a-f0-9]{10}$/.test(project ?? '')) params.set('project', 'team:' + item.scope + ':' + project);
    }
    return url.pathname + url.search + url.hash;
  }
  const personal = /^\/project-media\/personal\/([^/]+)$/.exec(url.pathname);
  const team = /^\/project-media\/team\/(?:([a-f0-9]{64})\/)?([^/]+)$/.exec(url.pathname);
  const path = personal ? mediaPath({}, personal[1]) :
    team && (team[1] || item.scope) ? mediaPath({ scope: team[1] || item.scope }, team[2]) : undefined;
  if (path) return path + url.search + url.hash;
}
