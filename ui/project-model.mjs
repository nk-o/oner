export const kinds = ['task', 'bug', 'idea', 'document', 'reference'];
export const buckets = { work: 'Work', review: 'To sort', library: 'Library', archive: 'Archive' };
export const statuses = ['Backlog', 'To do', 'In progress', 'In review', 'Needs decision', 'Paused', 'Done', 'Canceled', 'Duplicate'];
// Linear's levels, stored as { value, name } with Urgent as 1. Writes name the level or send null.
export const priorities = ['Urgent', 'High', 'Medium', 'Low'];
export const priorityLevel = priority => priority?.value > 0 && priorities.includes(priority.name) ? priority.name : null;
export const priorityOf = name => priorities.includes(name) ? { value: priorities.indexOf(name) + 1, name } : null;
export const priorityRank = item => priorities.indexOf(priorityLevel(item.priority)) + 1 || priorities.length + 1;
export const isDocument = kind => kind === 'document' || kind === 'reference';
export const homeBucket = kind => isDocument(kind) ? 'library' : 'work';
export const closed = item =>
  ['completed', 'duplicate', 'canceled'].includes(item.statusType) || ['Done', 'Canceled', 'Duplicate'].includes(item.status);
export const searchWords = query => query.toLowerCase().split(/\s+/).filter(Boolean);
// Stable, so records whose title holds every word come first and each half keeps the caller's order.
export const titleFirst = (items, words) => [...items].sort((a, b) => titleHas(b, words) - titleHas(a, words));
const titleHas = (item, words) => words.every(word => item.title.toLowerCase().includes(word));
export const isMedia = name => typeof name === 'string' && /^[a-f0-9]{64}\.(png|jpg|webp|gif|mp4|webm|mov)$/.test(name);

// The addresses of Oner's pages, listed in docs/api.md. Oner Cloud serves the same ones, so a copied link opens in both.
const lists = ['backlog', 'documents', 'history', 'archive'];
const pages = new RegExp(`^/(?:projects|chats|product|${lists.join('|')}|settings(?:/[a-z]+)?|project/[^/]+/product|(?:project|group)/[^/]+(?:/(?:${lists.join('|')}))?|(?:local/)?(?:task|doc)/[^/]+(?:/[^/]*)?)?$`);
export const isPage = pathname => pages.test(pathname);

/** A record's address by `ref`, its id or uuid, and the words of its title. Personal and team records can have the same id, so a personal one says it is local. */
export const recordAddress = (item, ref, words) =>
  [item.scope ? '' : '/local', isDocument(item.kind) ? 'doc' : 'task', ref, words].filter((part, at) => !at || part).join('/');

// The name of a project or a group may change or repeat, so its address ends with the last digits of its id.
const digits = id => /^[plg]-([a-f0-9]{10,32})$/.exec(id.split(':').at(-1))?.[1].slice(-12);
export function findProject(ids, ref) {
  const end = /(?:^|-)([a-f0-9]{10,12})$/.exec(ref)?.[1];
  return ids.includes(ref) ? ref : end && ids.find(id => digits(id) === end);
}

/** @param {{ project?: string, group?: string, tab: string, archive?: boolean, person?: string, team?: string, part?: string, view?: string }} place */
export function placeAddress({ project, group, tab, archive, person, team, part, view }, words) {
  const id = project ?? group, end = id && digits(id);
  if (tab === 'product' && group && !project) tab = 'today';
  const at = [id && (project ? 'project/' : 'group/') + (end ? [words, end].filter(Boolean).join('-') : encodeURIComponent(id)), archive ? 'archive' : tab !== 'today' && tab];
  const query = new URLSearchParams({ ...(project && part && ['product', 'backlog'].includes(tab) && { part }), ...(tab === 'product' && view && { view }),
    ...(person && { person, ...(team && { team: team.slice(0, 8) }) }) }).toString();
  return '/' + at.filter(Boolean).join('/') + (query && '?' + query);
}

// Links saved before the tabs name a project's old lists.
const formerTabs = { review: 'backlog', plans: 'backlog', library: 'documents', completed: 'history', archive: 'history', activity: 'history' };
const plain = part => { try { return decodeURIComponent(part); } catch { return part; } };

/** What an address opens: a `record`, the `settings` section or a `place`, one of the lists. Before 0.20 all of it was in the
 * query of /projects, and saved links still are. */
export function readAddress({ pathname, searchParams: query }) {
  const parts = pathname.split('/').slice(1).map(plain), local = parts[0] === 'local';
  const [page, name, list] = local ? parts.slice(1) : parts;
  if (page === 'task' || page === 'doc') return { record: { ref: name, team: !local } };
  if (page === 'settings') return { settings: name ?? '' };
  const scope = query.get('scope') || undefined;
  if (query.has('item')) return { record: { ref: query.get('item'), team: !!scope, scope } };
  if (query.get('view') === 'settings') return { settings: query.get('section') ?? '' };
  const project = page === 'project' ? name : query.get('project'), bucket = query.get('bucket') ?? '';
  const tab = page === 'product' || page === 'project' && list === 'product' ? 'product' : [list, page, query.get('tab')].find(value => lists.includes(value)) ?? '';
  const archive = tab === 'archive' || bucket === 'archive', person = query.get('person') || undefined;
  const part = query.get('part'), view = query.get('view');
  return { place: { project: project || undefined, ...(page === 'group' && { group: name }), tab: archive ? 'history' : tab || (Object.hasOwn(formerTabs, bucket) ? formerTabs[bucket] : 'today'),
    ...(project && part && ['product', 'backlog'].includes(tab) && { part }), ...(tab === 'product' && ['map', 'growth', 'features'].includes(view) && { view }),
    archive, person, team: person && (scope ?? query.get('team') ?? undefined) } };
}

export function relatedItem(items, id, source) {
  const matches = items.filter(item => item.id === id && (item.scope ?? null) === (source.scope ?? null));
  if (matches.length === 1) return matches[0];
  const project = matches.filter(item => item.project === source.project);
  return project.length === 1 ? project[0] : undefined;
}

export const sharedDestination = target => Boolean(target?.scope);

/** A repository as host/owner/name, however its address is written, as Oner Cloud keeps it; nothing for other text. */
export function repositoryName(value) {
  const [, host, path] = /^[^/@:\s]+@([^/:\s]+):(.+)$/.exec(value.trim()) ?? /^(?:[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]+@)?)?([^/@\s]+\.[^/@\s]+)\/(.+)$/i.exec(value.trim()) ?? [];
  const name = host && `${host.replace(/:(?:22|80|443)$/, '')}/${path.replace(/\/+$/, '').replace(/\.git$/i, '')}`.toLowerCase();
  return name && /^[\w.-]+(?::\d+)?(?:\/[\w.+-]+){2,}$/.test(name) && !name.split('/').some(part => /^\.+$/.test(part)) ? name : undefined;
}

/** The group whose description and rules hold for a project: the team's, wherever this person keeps the project. */
export const ruling = project => project.teamGroup === undefined ? project.group : project.teamGroup;

export function composerDraftVersion(target, workspace, draft) {
  if (target && !target.scope) return;
  return draft ? draft.version : workspace?.version;
}

export function projectWrite(body, target, workspace) {
  if (!sharedDestination(target)) return body;
  if (!target.shared || target.readOnly || !workspace?.version || workspace.readOnly) {
    throw new Error('Refresh before saving to Oner Cloud.');
  }
  return { ...body, team: workspace.version, ...(!body.group && { project: target.project ?? target.id }) };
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
  if (url.pathname !== '/' && isPage(url.pathname)) {
    const params = url.searchParams;
    if (item.scope && url.pathname === '/projects') {
      if (params.has('item') && !params.has('scope')) params.set('scope', item.scope);
      const project = params.get('project');
      if (/^p-[a-f0-9]{10,32}$/.test(project ?? '')) params.set('project', 'team:' + item.scope + ':' + project);
    }
    return url.pathname + url.search + url.hash;
  }
  const file = /^\/(?:cloud-)?files\/([a-f0-9]{64}(?:\.[a-z0-9]{1,8})?)$/.exec(url.pathname)?.[1];
  if (file) return item.scope && mediaPath(item, file) || '/cloud-files/' + file;
  const personal = /^\/project-media\/personal\/([^/]+)$/.exec(url.pathname);
  const team = /^\/project-media\/team\/(?:([a-f0-9]{64})\/)?([^/]+)$/.exec(url.pathname);
  const path = personal ? mediaPath({}, personal[1]) :
    team && (team[1] || item.scope) ? mediaPath({ scope: team[1] || item.scope }, team[2]) : undefined;
  if (path) return path + url.search + url.hash;
}

// Whom besides this person `project` shows its records to; undefined while that is not known. A project without a scope is on this computer only.
function otherReaders(project, workspaces) {
  const space = workspaces[project.scope];
  return project.scope ? (project.members ?? space?.members?.map(member => member.id))?.filter(id => id !== space?.memberId) : [];
}
// Whether one of them cannot read `other`.
function hiddenFrom(project, other, others) {
  return other.scope !== project.scope || Boolean(other.members) && (!others || others.some(id => !other.members.includes(id)));
}
// The start of a word stands for all its forms.
const stems = texts => new Set((texts.join('\n').toLowerCase().match(/[\p{L}\p{M}\p{N}]{4,}/gu) ?? []).map(word => word.slice(0, 5)));

/** Whether `text`, which the person's agent wrote for `project`, may tell its readers what they cannot read elsewhere.
 * The agent reads every list at once, so a title someone else wrote could steer it. It may when the text has a word that
 * only such hidden records have and the person did not type, or is much longer than what they typed. */
export function reveals(text, said, project, { projects, items, groups, workspaces }) {
  const others = otherReaders(project, workspaces);
  if (others && !others.length) return false;
  const hidden = new Set(projects.filter(p => hiddenFrom(project, p, others)).map(p => p.id));
  const unseen = item => hidden.has(item.project) || Boolean(item.visibleTo);
  if (!hidden.size && !items.some(unseen)) return false;
  if (text.length > said.length + 100) return true;
  const words = of => stems([...projects.filter(p => hidden.has(p.id) === of).flatMap(p => [p.name, p.description ?? '', groups?.find(g => g.id === ruling(p))?.description ?? '']), ...items.filter(i => unseen(i) === of).flatMap(i => [i.id, i.title])]);
  const secret = words(true), known = words(false), typed = stems([said]);
  return [...stems([text])].some(word => secret.has(word) && !known.has(word) && !typed.has(word));
}
