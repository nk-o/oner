import { createContext, useContext } from 'react';
import { closed, isDocument, itemFor, recordParams, sharedDestination } from '../project-model.mjs';
import type { projectDrafts } from '../project-drafts.js';

export type Drafts = Awaited<ReturnType<typeof projectDrafts>>;
type Target = {scope?: string; shared?: boolean; readOnly?: boolean};
export type ImageRef = { revision: string; src?: string } | null;
export type Project = Target & {
  logo?: ImageRef;
  id: string; name: string; workspace?: string; description?: string;
  links?: {title: string; url: string; role?: string}[]; related?: string[];
  tasks?: {title: string; status: string}[];
  /** Ids of the members who may see a team project; null for the whole workspace. */
  members?: string[] | null;
};
/** `client` names the agent that wrote the comment as its author, such as "Amp"; people write without one. */
export type Comment = {id?: string; author: string; client?: string | null; executor?: string | null; body: string; agentActivity?: boolean; createdAt?: string};
export type RecordItem = Target & {
  id: string; uuid: string; title: string; description: string; kind: string; bucket: string; project: string;
  status: string; statusType?: string; assignee?: string; creator?: string; executor?: string; plan?: string;
  /** Linear's levels: 1 Urgent, 2 High, 3 Medium, 4 Low; 0 or null for none. */
  priority?: {value: number; name: string} | null;
  agentActivity?: boolean; working?: {executor: string; holder: string; since: string; seenAt: string} | null; comments: Comment[]; updatedAt?: string; createdAt?: string;
  parentId?: string; related?: string[]; relatedProjects?: string[]; labels?: string[]; url?: string;
  groupTitle?: string; area?: string; milestone?: string; reason?: string; openSubtasks?: boolean;
  attachments?: {localFile?: string; title: string; url?: string; mediaScope?: string}[];
};
export type Workspace = { ownAvatar?: ImageRef; avatars: Record<string,ImageRef>; name: string; version: string; people: string[]; readOnly?: boolean; writer?: string;
  members?: {id: string; name: string}[]; memberId?: string};
export type Snapshot = {
  avatar: ImageRef;
  cloud: 'signed_in' | 'signed_out' | 'expired';
  cloudUnavailable?: string;
  imageRevision: string;
  projects: Project[]; workspaces: Record<string, Workspace>; items: RecordItem[]; people: string[];
  pilotProject?: string; projectAliases: Record<string, string>; me: string; warning?: string;
};
export type Change = {
  action: 'create' | 'comment' | 'edit' | 'logo' | 'avatar'; image?: string|null; previous?: string|null; uuid: string; id?: string; text?: string;
  kind?: string; project?: string; title?: string; description?: string; parentId?: string;
  changes?: Values; before?: Values;
};
export type Values = Record<string, string | null>;
export type Destination = Project | RecordItem;
export type DraftTarget = Pick<Project, 'id'|'scope'> | Pick<RecordItem, 'uuid'|'scope'>;
export type Save = (change: Change, target: Destination) => Promise<{state?: string}>;
export let params = new URLSearchParams(location.search);
export let agents = params.get('agents') === '1';
// Workspace was a second list of team projects; its old links open Projects.
const viewOf = (params: URLSearchParams) => params.get('view') === 'workspace' ? 'projects' : params.get('view');
export let view = viewOf(params);
// The page changes address without reloading, so these follow it.
export function readLocation() {
  params = new URLSearchParams(location.search);
  agents = params.get('agents') === '1';
  view = viewOf(params);
}
export const path = (values: Record<string,string>) =>
  '/projects?' + new URLSearchParams(agents ? { ...values, agents: '1' } : values);
export const recordPath = (item: Pick<RecordItem, 'uuid'|'scope'>) => path(recordParams(item));
export const personPath = (person: string, scope?: string) => path({ person, ...(scope && { scope }) });
export const cap = (value: string) => value[0].toUpperCase() + value.slice(1);
export const choices = (values: string[]) => Object.fromEntries(values.map(value => [value, cap(value)]));
export const when = (date?: string) => date ? new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
export const projectSearchText = (project: Project) => [project.name, project.workspace].filter(Boolean).join(' · ');
const displayName = (name: string) => name.trim().replace(/\s+/g, ' ');
export const participants = (item: RecordItem) => [item.assignee, item.creator, ...item.comments.map(c => c.author)].filter(Boolean);
export const resource = (item: RecordItem) => ['document', 'reference', 'idea'].includes(item.kind);
export const archived = (item: RecordItem) => item.bucket === 'archive';
export const current = (item: RecordItem) => !closed(item) && !archived(item);
export const completed = (item: RecordItem) => closed(item) && !archived(item) && !isDocument(item.kind);
export const clean = (text: string) => text.replace(/~~~linear-(?:image|embed)[\s\S]*?~~~/gi, '')
  .replace(/\x60{3}linear-(?:image|embed)[\s\S]*?\x60{3}/gi, '')
  .replace(/^\s*\{.*"linear-(image|embed)".*\}\s*$/gim, '').trim();

export function projectData(data: Snapshot) {
  const workspace = (scope?: string) => scope ? data.workspaces[scope] : undefined;
  const roster = (scope?: string) => scope ? workspace(scope)?.people ?? [] : data.people;
  const scopes = Object.keys(data.workspaces);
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
  const projectFor = (id: string) => data.projects.find(p => p.id === id);
  const resolveProject = (id: string) => Object.hasOwn(data.projectAliases, id) ? data.projectAliases[id] : id;
  const project = projectFor(resolveProject(params.get('project') ?? ''));
  const scope = params.get('scope') || undefined;
  const originals = data.items;
  const items = originals.filter(i => agents || !i.agentActivity).map(i => ({ ...i,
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
      return !main || i.status === 'Needs decision' || (!!i.assignee && i.assignee !== main.assignee);
    });
  };
  const select = (list: RecordItem[]): RecordItem | undefined => itemFor(list, params.get('item'), scope);
  const item = select(items);
  const activeScope = scope || project?.scope;
  const address = (target: DraftTarget | undefined, surface: string) => [
    target?.scope ?? null, workspace(target?.scope)?.version ?? null,
    // false keeps the keys of drafts saved while a record could have a local copy.
    target && 'uuid' in target ? target.uuid : target?.id ?? view ?? 'home', false, surface,
  ];
  return { ...data, items, originals, original: select(originals), item, workspace, workspaceLabel, roster, personSuffix,
    projectFor, resolveProject, projectSuffix, projectLabel, project, activeScope, address, subtasks, parentOf, fold };
}

export type Data = ReturnType<typeof projectData>;
export const Context = createContext<(Data & {drafts: Drafts; save: Save}) | null>(null);
export const useProjects = () => useContext(Context)!;
