export const kinds = ['task', 'bug', 'idea', 'document', 'reference'];
export const buckets = { work: 'Work', review: 'To sort', library: 'Library', history: 'History' };
export const statuses = ['Backlog', 'To do', 'In progress', 'Needs decision', 'Paused', 'Done', 'Canceled', 'Duplicate'];
export const isDocument = kind => kind === 'document' || kind === 'reference';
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

export const sharedDestination = target => Boolean(target?.scope && !target.teamCopy);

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
  if (href.startsWith('/projects?')) {
    const url = new URL(href, 'http://localhost');
    if (item.scope && url.searchParams.has('item') && !url.searchParams.has('scope')) url.searchParams.set('scope', item.scope);
    return url.pathname + url.search + url.hash;
  }
  const media = /^\/project-media\/(team|personal)\/([^/]+)$/.exec(href);
  if (media) return media[1] === 'team' && item.scope ?
    mediaPath({ scope: item.scope }, media[2]) : media[1] === 'personal' ? mediaPath({}, media[2]) : undefined;
  if (/^https?:\/\//i.test(href)) return href;
  const scoped = /^\/project-media\/team\/([a-f0-9]{64})\/([^/]+)$/.exec(href);
  if (scoped) return mediaPath({ scope: scoped[1] }, scoped[2]);
}
