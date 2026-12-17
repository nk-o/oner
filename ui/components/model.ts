import { createContext, useContext } from 'react';
import { closed, isDocument, itemFor, recordParams, sharedDestination } from '../project-model.mjs';
import type { projectDrafts } from '../project-drafts.js';

export type Drafts = Awaited<ReturnType<typeof projectDrafts>>;
type Target = {scope?: string; shared?: boolean; readOnly?: boolean; teamCopy?: boolean};
export type ImageRef = { revision: string; src?: string } | null;
export type Project = Target & {
  logo?: ImageRef;
  id: string; name: string; workspace?: string; description?: string;
  links?: {title: string; url: string; role?: string}[]; related?: string[];
  tasks?: {title: string; status: string}[];
};
export type Comment = {id?: string; author: string; authorScope?: string; body: string; agentActivity?: boolean; createdAt?: string};
export type RecordItem = Target & {
  id: string; uuid: string; title: string; description: string; kind: string; bucket: string; project: string; teamProject?: string;
  status: string; statusType?: string; assignee?: string; creator?: string; executor?: string; plan?: string;
  agentActivity?: boolean; localCopy?: boolean; comments: Comment[]; updatedAt?: string; createdAt?: string;
  parentId?: string; related?: string[]; relatedProjects?: string[]; labels?: string[]; url?: string;
  groupTitle?: string; area?: string; milestone?: string; reason?: string; openSubtasks?: boolean;
  attachments?: {localFile?: string; title: string; url?: string; mediaScope?: string}[];
};
export type Workspace = { ownAvatar?: ImageRef; avatars: Record<string,ImageRef>; name: string; version: string; people: string[]; readOnly?: boolean; writer?: string};
export type Snapshot = {
  avatar: ImageRef;
  cloud: 'signed_in' | 'signed_out' | 'expired';
  imageRevision: string;
  projects: Project[]; workspaces: Record<string, Workspace>; items: RecordItem[]; people: string[];
  pilotProject?: string; projectAliases: Record<string, string>; me: string; warning?: string;
};
export type Change = {
  action: 'create' | 'comment' | 'edit' | 'logo' | 'avatar'; image?: string|null; previous?: string|null; uuid: string; id?: string; text?: string;
  kind?: string; project?: string; title?: string; description?: string;
  changes?: Values; before?: Values;
};
export type Values = Record<string, string | null>;
export type Destination = Project | RecordItem;
export type DraftTarget = Pick<Project, 'id'|'scope'|'teamCopy'> | Pick<RecordItem, 'uuid'|'scope'|'teamCopy'>;
export type Save = (change: Change, target: Destination) => Promise<{state?: string}>;
export const params = new URLSearchParams(location.search);
export const agents = params.get('agents') === '1';
export const view = params.get('view');
export const path = (values: Record<string,string>) =>
  '/projects?' + new URLSearchParams(agents ? { ...values, agents: '1' } : values);
export const recordPath = (item: Pick<RecordItem, 'uuid'|'scope'|'localCopy'>, shared?: boolean) => path(recordParams(item, shared));
export const personPath = (person: string, scope?: string) => path({ person, ...(scope && { scope }) });
export const cap = (value: string) => value[0].toUpperCase() + value.slice(1);
export const choices = (values: string[]) => Object.fromEntries(values.map(value => [value, cap(value)]));
export const when = (date?: string) => date ? new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
export const projectSearchText = (project: Project) => [project.name, project.workspace].filter(Boolean).join(' · ');
const displayName = (name: string) => name.trim().replace(/\s+/g, ' ');
export const peopleScope = (item: RecordItem) => item.teamCopy ? undefined : item.scope;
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
  const select = (list: RecordItem[]): RecordItem | undefined =>
    params.get('shared') !== '1' || scope ? itemFor(list, params.get('item'), scope) : undefined;
  const item = select(items);
  const activeScope = scope || project?.scope;
  const address = (target: DraftTarget | undefined, surface: string) => [
    target?.scope ?? null, workspace(target?.scope)?.version ?? null,
    target && 'uuid' in target ? target.uuid : target?.id ?? view ?? 'home', Boolean(target?.teamCopy), surface,
  ];
  return { ...data, items, originals, original: select(originals), item, workspace, workspaceLabel, roster, personSuffix,
    projectFor, resolveProject, projectSuffix, projectLabel, project, activeScope, address };
}

export type Data = ReturnType<typeof projectData>;
export const Context = createContext<(Data & {drafts: Drafts; save: Save}) | null>(null);
export const useProjects = () => useContext(Context)!;
