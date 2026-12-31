import { createContext, useContext } from 'react';
import { closed, findProject, isDocument, placeAddress, readAddress, recordAddress, sharedDestination } from '../project-model.mjs';
import { slug } from './slug.mjs';
import { readMap, type Part } from './parts';
import type { projectDrafts } from '../project-drafts.js';

export type Drafts = Awaited<ReturnType<typeof projectDrafts>>;
type Target = {scope?: string; shared?: boolean; readOnly?: boolean};
export type ImageRef = { revision: string; src?: string } | null;
export type Project = Target & {
  logo?: ImageRef;
  id: string; name: string; workspace?: string; description?: string;
  /** Its repositories. `amp` names the project of one in Amp, such as acme/website; only a team's has it. */
  links?: {title: string; url: string; role?: string; amp?: string}[];
  /** The projects it uses, and what for by their ids. Which ones use it is read from them. */
  related?: string[]; usesFor?: Record<string, string>;
  /** Its own rules for agents, of a project of this computer; a team's are read with its details. */
  rules?: Record<string, Rule>;
  /** Ids of the members who may see a team project; null for the whole workspace. */
  members?: string[] | null;
  /** The id of the group this person keeps it in. */
  group?: string;
  /** The group a team keeps its project in, or null; a project of this computer has none. */
  teamGroup?: string | null;
  /** The sections of its documents in order, also empty ones; an Oner Cloud from before them sends none. */
  sections?: string[];
  mapped?: number; map?: Part[];
  /** How the product moves: its changes by week, the last 7 days at the end, and the features they brought. `changes` comes with the map. An Oner Cloud from before them sends none. */
  weeks?: number[]; fresh?: number; changes?: {at: string; parts: string[]}[];
};
export type Rule = {text: string; when?: string; roles?: string[]; mandatory?: boolean};
/** Projects kept together, and what holds for each of them. In a team, `mine` marks one this person may change, and `personal` one that only they see. */
export type Group = Target & {id: string; name: string; description: string; rules: Record<string, Rule>; logo?: ImageRef; mine?: boolean; personal?: boolean};
/** Where a project or a group stands in the person's own list: its rank, or out of sight. */
export type Rank = number | 'more';
/** `client` names the agent that wrote the comment as its author, such as "Amp"; people write without one. */
export type Comment = {id?: string; author: string; client?: string | null; executor?: string | null; body: string; agentActivity?: boolean; createdAt?: string;
  question?: {choices: Choice[]} | null; answerTo?: string | null};
export type Choice = {label: string; status?: string};
/** The question a record waits on until a person answers it. */
export type Question = {id: string; text: string; choices: Choice[]; author: string; executor?: string | null; askedAt: string};
/** The session that stopped last on a team record, with what people answered it since or what it ended with. Only its holder gets the `link`. `saving` marks an answer that is on its way. */
export type LastWork = {executor: string; holder: string; link: string | null; answer: {question: string; text: string; author: string; at: string} | null; result: string | null; saving?: boolean};
export type Note = {id: string; text: string; done: boolean; createdAt: string; scope?: string};
export type Proposal = {id: string; uuid: string; scope: string; project: string; changes: Record<string,string | null>; before: Record<string,string | null>;
  reason: string; news?: string; author: string; executor: string; decider: string; createdAt: string};
export type Pending = Proposal & {item: RecordItem};
export type RecordItem = Target & {
  parts?: string[];
  id: string; uuid: string; title: string; description: string; kind: string; bucket: string; project: string;
  status: string; statusType?: string; assignee?: string; creator?: string; executor?: string; plan?: string;
  /** Linear's levels: 1 Urgent, 2 High, 3 Medium, 4 Low; 0 or null for none. */
  priority?: {value: number; name: string} | null;
  agentActivity?: boolean; working?: {executor: string; holder: string; since: string; seenAt: string} | null; question?: Question | null; lastWork?: LastWork | null; comments: Comment[]; updatedAt?: string; createdAt?: string;
  /** Set on a team record once its text and discussion are read; a list comes without them. */
  whole?: boolean;
  /** The start of each comment of the last 30 days on a team record, read for History. */
  lately?: Comment[];
  parentId?: string; related?: string[]; relatedProjects?: string[]; labels?: string[]; url?: string;
  /** Where a document stands among those of its section, the lowest first; null stands before them all. An Oner Cloud from before places sends none. */
  place?: number | null;
  /** `me` when only this person sees it; an Oner Cloud from before that, and this computer, name nothing. */
  visibleTo?: 'me' | null;
  /** Whether this person may choose who sees it. */
  canHide?: boolean;
  groupTitle?: string; area?: string; milestone?: string; reason?: string; openSubtasks?: boolean;
  attachments?: {localFile?: string; title: string; url?: string; mediaScope?: string}[];
};
export type Workspace = { avatars: Record<string,ImageRef>; name: string; version: string; people: string[]; readOnly?: boolean; writer?: string;
  members?: {id: string; name: string}[]; memberId?: string; chats?: boolean;
  /** The id of the member who sets the order and the groups everyone starts from. */
  owner?: string};
export type Snapshot = {
  avatar: ImageRef;
  cloud: 'signed_in' | 'signed_out' | 'expired';
  cloudUrl?: string;
  cloudUnavailable?: string;
  imageRevision: string;
  projects: Project[]; workspaces: Record<string, Workspace>; items: RecordItem[]; people: string[];
  projectAliases: Record<string, string>; me: string; warning?: string;
  /** This person's own order of work and notes; an Oner Cloud from before them sends neither. */
  next?: {uuid: string; scope?: string}[]; notes?: Note[]; proposals?: Proposal[]; /** What agents changed themselves in the last days, while it can be put back. */ settled?: Proposal[];
  /** This person's own threads in Amp by the uuid of a team record; null until they connect Amp. An Oner Cloud from before it sends none. */
  amp?: Record<string, string> | null;
  /** Amp on this computer runs them, and it cannot stop an agent. */
  ampHere?: boolean;
  /** The groups of projects, and where a project or a group stands for this person by its id: their own place, else the team's. */
  groups?: Group[]; order?: Record<string, Rank>; teamOrder?: Record<string, Rank>;
  /** Agents installed on this computer that can file requests; Oner Cloud's page has none. */
  agents?: string[];
};
export type Change = {
  parts?: string[];
  action: 'create' | 'comment' | 'edit' | 'logo'; image?: string|null; previous?: string|null; uuid: string; id?: string; text?: string;
  kind?: string; project?: string; group?: string; title?: string; description?: string; parentId?: string; visibleTo?: 'me' | null;
  changes?: Values; before?: Values; answerTo?: string; choice?: string;
};
export type Values = Record<string, string | string[] | null>;
export type Destination = Project | Group | RecordItem;
export type DraftTarget = Pick<Project, 'id'|'scope'> | Pick<RecordItem, 'uuid'|'scope'>;
export type Save = (change: Change, target: Destination) => Promise<{state?: string}>;
const agentsShown = () => new URLSearchParams(location.search).get('agents') === '1';
export let agents = agentsShown();
export const tabs = {today: 'Today', backlog: 'Backlog', product: 'Product', documents: 'Documents', history: 'History'};
export type Tab = keyof typeof tabs;
/** Outside a project the map shows all of them. */
export const tabName = (tab: Tab, project?: Project) => tab === 'product' && !project ? 'Products' : tabs[tab];
/** The list on screen. A record or Settings opens over it, so its address comes from the page it was opened from.
 * `team` is the start of the scope a person was picked from, when others of that name are left out. */
export type Place = {project?: string; group?: string; tab: Tab; person?: string; team?: string; archive?: boolean; part?: string; view?: 'map' | 'growth' | 'features'};
type Named = {ref: string; team: boolean; scope?: string};
type Address = {record?: Named; settings?: string; place?: Place};
export const addressOf = (url: URL): Address => readAddress(url);
export const isOver = ({place}: Address) => !place;
/** The record the address opens, by its id until the record was found and by its uuid from then on. */
export let opened: Named | undefined;
/** The section of Settings on screen, or nothing while they are closed. */
export let settings: string | undefined;
export let behind: string | undefined;
/** The conversation on screen or underneath the record opened from it. */
export let chatPage: URL | undefined;
/** The uuid and scope this history entry keeps for the record it opened. */
export let found: {uuid: string; scope?: string} | undefined;
export let place: Place;
// The page changes address without reloading, so these follow it.
export function readLocation() {
  agents = agentsShown();
  const here = addressOf(new URL(location.href));
  found = here.record && history.state?.record;
  opened = here.record && found ? {ref: found.uuid, team: !!found.scope, scope: found.scope} : here.record;
  settings = here.settings;
  behind = isOver(here) ? history.state?.behind : undefined;
  const base = new URL(behind ?? location.href, location.origin);
  chatPage = base.pathname === '/chats' ? base : undefined;
  const list = here.place ?? addressOf(new URL(behind ?? '/', location.origin)).place;
  place = {tab: 'today', ...list, ...(list?.project && {project: read?.records.resolveProject(list.project) ?? list.project}),
    ...(list?.group && {group: read?.records.resolveGroup(list.group) ?? list.group})};
  if (place.tab === 'product' && read) {
    const project = read.records.projectFor(place.project ?? '');
    if (place.project ? project?.mapped === undefined : !read.records.products.length) place = {project: place.project, tab: 'today'};
    // Growth has no level inside a part, and all products have no Features.
    else place.view ??= (!project ? ['growth'] as const : place.part ? ['features'] as const : ['growth', 'features'] as const).find(view => view === kept('product')) ?? 'map';
    if (place.view === 'growth' && !read.records.growing(project)) place.view = 'map';
  }
}
const withAgents = (address: string) => agents ? address + (address.includes('?') ? '&' : '?') + 'agents=1' : address;
export const placePath = (place: Place) => withAgents(placeAddress(place, slug((place.project ? read?.records.projectFor(place.project) : read?.records.groupFor(place.group))?.name ?? '')));
export const settingsPath = (section?: string) => withAgents('/settings' + (section ? '/' + section : ''));
// What stays between visits: on this device, and only while the browser keeps storage.
export function kept(key: string, next?: string) {
  try {
    if (next === undefined) return localStorage.getItem('oner:' + key);
    localStorage.setItem('oner:' + key, next);
  } catch {}
  return null;
}

type Ref = Pick<RecordItem, 'uuid'|'scope'>;
/** Tells records apart in lists, menus and filters. */
export const recordKey = ({uuid, scope}: Ref) => (scope ?? '') + ' ' + uuid;
export const proposalKey = ({id, scope}: Proposal) => scope + ' ' + id;
// A record that is being saved has no id yet, and imported ones or those of two teams can share one; the uuid names those.
export function recordPath(item: Ref & Partial<RecordItem>) {
  const {id} = item, named = id && /^[\w-]+$/.test(id) && read?.records.named(id, !!item.scope).length === 1;
  return withAgents(recordAddress(item, named ? id : item.uuid, slug(item.title ?? '')));
}
export const isNamed = ({ref, team, scope}: Named, item: Ref & {id?: string}) =>
  !!item.scope === team && (!scope || item.scope === scope) && (item.uuid === ref || item.id === ref);
export const isOpen = (item: Ref & {id?: string}) => !!opened && isNamed(opened, item);
export const cap = (value: string) => value[0].toUpperCase() + value.slice(1);
export const when = (date?: string) => date ? new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
export const projectSearchText = (project: Project) => [project.name, project.workspace].filter(Boolean).join(' · ');
const displayName = (name: string) => name.trim().replace(/\s+/g, ' ');
/** What is known here of the talk on a record: all of it, or on a team record nobody opened what was said lately. */
export const talk = ({comments, lately = []}: RecordItem) => [...lately.filter(l => !comments.some(c => c.id === l.id)), ...comments];
export const participants = (item: RecordItem) => [item.assignee, item.creator, ...item.comments.map(c => c.author)].filter(Boolean);
export const resource = (item: RecordItem) => ['document', 'reference', 'idea'].includes(item.kind);
export const archived = (item: RecordItem) => item.bucket === 'archive';
export const current = (item: RecordItem) => !closed(item) && !archived(item);
export const completed = (item: RecordItem) => closed(item) && !archived(item) && !isDocument(item.kind);
export const clean = (text: string) => text.replace(/~~~linear-(?:image|embed)[\s\S]*?~~~/gi, '')
  .replace(/\x60{3}linear-(?:image|embed)[\s\S]*?\x60{3}/gi, '')
  .replace(/^\s*\{.*"linear-(image|embed)".*\}\s*$/gim, '').trim();

// What does not depend on the address stays between pages, and goes with the snapshot it came from.
let read: {data: Snapshot; agents: boolean; records: ReturnType<typeof readRecords>} | undefined;
readLocation();
export function projectData(data: Snapshot) {
  if (read?.data !== data || read.agents !== agents) read = {data, agents, records: readRecords(data)};
  const {records} = read, {workspace, projectFor} = records;
  // An id that several records share opens none of them rather than a wrong one.
  const select = (list: RecordItem[]) => { const found = opened ? list.filter(isOpen) : []; return found.length === 1 ? found[0] : undefined; };
  const project = projectFor(place.project ?? ''), group = place.project ? undefined : records.groupFor(place.group);
  const address = (target: DraftTarget | undefined, surface: string) => [
    target?.scope ?? null, workspace(target?.scope)?.version ?? null,
    // false keeps the keys of drafts saved while a record could have a local copy.
    target && 'uuid' in target ? target.uuid : target?.id ?? (settings === undefined ? 'home' : 'settings'), false, surface,
  ];
  const product = project && records.maps.get(project.id), part = place.part ? product?.byId.get(place.part) : undefined;
  return {...records, original: select(records.originals), item: select(records.items), project, group, product, part, address};
}

function readRecords(data: Snapshot) {
  const workspace = (scope?: string) => scope ? data.workspaces[scope] : undefined;
  const roster = (scope?: string) => scope ? workspace(scope)?.people ?? [] : data.people;
  const scopes = Object.keys(data.workspaces);
  const avatarIn = (team: Workspace, name: string) => Object.hasOwn(team.avatars, name) ? team.avatars[name] : null;
  // The Oner Cloud account in use. Its name and avatar are the person's in every project.
  const [scope, signed] = Object.entries(data.workspaces).find(([,w]) => w.writer) ?? [];
  const account = signed && {scope: scope!, version: signed.version, name: signed.writer!, avatar: avatarIn(signed, signed.writer!)};
  const avatarOf = (name: string, scope?: string) => {
    const team = workspace(scope);
    if (scope ? account?.scope === scope && account.name === name : name === data.me || name === account?.name) return account ? account.avatar : data.avatar;
    return team ? avatarIn(team, name) : null;
  };
  const workspaceLabel = (scope?: string) => scopes.length > 1 ? workspace(scope)?.name : undefined;
  const projectSuffix = (project: Project, candidates = data.projects) => {
    const name = displayName(project.name);
    if (!candidates.some(p => p.id !== project.id && displayName(p.name) === name)) return;
    return project.scope ? workspaceLabel(project.scope) ?? 'Team' : 'Local';
  };
  const projectLabel = (project: Project, candidates?: Project[]) =>
    [project.name, projectSuffix(project, candidates)].filter(Boolean).join(' · ');
  const personSuffix = (name: string, scope?: string) => {
    const label = displayName(name);
    if (![undefined, ...scopes].some(other => other !== scope && roster(other).some(person => displayName(person) === label))) return;
    return scope ? workspaceLabel(scope) ?? 'Team' : 'Personal';
  };
  /** The names of those who see a project: all of its workspace, or the ones it is shown to. `alone`: what only this person sees. */
  const readers = (scope?: string, project?: Project, alone?: boolean) => {
    const team = workspace(scope), seen = alone ? [] : project && others(project, team);
    return roster(scope).filter(name => !seen || name === team?.writer || seen.some(m => m.name === name));
  };
  const projectFor = (id: string) => data.projects.find(p => p.id === id);
  const groupFor = (id?: string) => data.groups?.find(g => g.id === id);
  const resolveGroup = (ref: string) => findProject(data.groups?.map(g => g.id) ?? [], ref) ?? ref;
  // A project moved to Oner Cloud still answers to its address on this computer.
  const resolveProject = (ref: string) => {
    const id: string = findProject([...data.projects.map(p => p.id), ...Object.keys(data.projectAliases)], ref) ?? ref;
    return Object.hasOwn(data.projectAliases, id) ? data.projectAliases[id] : id;
  };
  const originals = data.items;
  const ids = Map.groupBy(originals, i => !!i.scope + ' ' + i.id);
  const named = (id: string, team: boolean) => ids.get(team + ' ' + id) ?? [];
  const items: RecordItem[] = originals.filter(i => agents || !i.agentActivity).map(i => ({ ...i,
    readOnly: i.readOnly || (sharedDestination(i) && workspace(i.scope)?.readOnly),
    comments: i.comments.filter(c => agents || !c.agentActivity),
  })).sort((a,b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0));
  // Same rule as relatedItem: an id within the record's scope, the record's project breaking a tie.
  const byId = Map.groupBy(items, i => (i.scope ?? '') + ' ' + i.id);
  const parents = new Map<RecordItem, RecordItem>();
  for (const i of items) {
    const matches = i.parentId ? byId.get((i.scope ?? '') + ' ' + i.parentId) ?? [] : [];
    const found = matches.length === 1 ? matches : matches.filter(m => m.project === i.project);
    if (found.length === 1 && found[0] !== i) parents.set(i, found[0]);
  }
  const ancestors = (i: RecordItem) => {
    const list: RecordItem[] = [];
    for (let p = parents.get(i); p && !list.includes(p); p = parents.get(p)) list.push(p);
    // A record on a parentId cycle counts as a main task, so the cycle cannot hide it.
    return list.includes(i) ? [] : list;
  };
  const subtaskLists = Map.groupBy([...parents.keys()].flatMap(i => ancestors(i).map(main => [main, i] as const)), ([main]) => main);
  // Every level below a task, finished ones included.
  const subtasks = (main: RecordItem) => subtaskLists.get(main)?.map(([,i]) => i) ?? [];
  const parentOf = (i: RecordItem) => parents.get(i);
  // A subtask folds into a task listed with it, unless it needs a decision or someone else owns it.
  const fold = (list: RecordItem[]) => {
    const listed = new Set(list);
    return list.filter(i => {
      const main = ancestors(i).find(a => listed.has(a));
      return !main || !!i.question || i.status === 'Needs decision' || (!!i.assignee && i.assignee !== main.assignee);
    });
  };
  const maps = new Map(data.projects.filter(p => p.mapped && p.map).map(p => [p.id, readMap(p, items)]));
  // The map of all products holds those with a map of their own, and what is linked with another project.
  const linked = new Set(data.projects.flatMap(p => (p.related ?? []).filter(projectFor).flatMap(id => [p.id, id])));
  const products = data.projects.some(p => p.mapped) ? data.projects.filter(p => p.mapped || linked.has(p.id)) : [];
  const growing = (project?: Project) => !!(project ? project.weeks : products.some(p => p.mapped && p.weeks));
  const byRecord = (data.proposals?.length || data.settled?.length) && new Map(items.map(i => [recordKey(i), i]));
  const withItem = (list: Proposal[] = []): Pending[] => list.flatMap(p => {
    const item = byRecord && byRecord.get(recordKey(p));
    return item && item.project === p.project ? [{...p,item}] : [];
  });
  const pending = withItem(data.proposals), settled = withItem(data.settled);
  return { ...data, items, originals, maps, products, growing, pending, settled, account, avatarOf, workspace, workspaceLabel, roster, readers, personSuffix,
    projectFor, resolveProject, groupFor, resolveGroup, named, projectSuffix, projectLabel, subtasks, parentOf, fold };
}

export type Data = ReturnType<typeof projectData>;
export const Context = createContext<(Data & {drafts: Drafts; save: Save}) | null>(null);
export const useProjects = () => useContext(Context)!;

/** The other members who see a team project, when it is not open to the whole workspace. */
export const others = (project: Project, team?: Workspace) => project.members && team?.members ? team.members.filter(m => m.id !== team.memberId && project.members!.includes(m.id)) : undefined;
