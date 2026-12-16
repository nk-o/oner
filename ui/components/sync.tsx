import { useSyncExternalStore } from 'react';
import { projectWrite, refusalReason } from '../project-model.mjs';
import { projectDrafts } from '../project-drafts.js';
import { agents, params, projectData, type Change, type Data, type Drafts, type Save, type Values } from './model';
import { Modal } from './controls';

const profile = document.querySelector<HTMLMetaElement>('meta[name=draft-profile]')!.content;
const headers = { 'X-Profile': profile };
const token = document.querySelector<HTMLMetaElement>('meta[name=token]')!;
const endpoint = '/api/project-sync';

export async function renewToken() {
  const page = await fetch('/projects');
  const html = new DOMParser().parseFromString(await page.text(), 'text/html');
  if (!page.ok || html.querySelector<HTMLMetaElement>('meta[name=draft-profile]')?.content !== profile) {
    throw new Error('Waiting for the original Projects panel to reconnect.');
  }
  token.content = html.querySelector<HTMLMetaElement>('meta[name=token]')!.content;
}

async function post(path: string, body: object) {
  const send = () => fetch(path, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'X-Token': token.content },
    body: JSON.stringify(body),
  });
  let response = await send();
  if (response.status === 403) {
    await renewToken();
    response = await send();
  }
  const result = await response.json();
  if (result.profileChanged) throw new Error(result.error);
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status, reason: result.reason });
  return result;
}

export type Shared = Change & {project: string; team: string; writer: string; operation: string};
export type Refusal = {error?: string; reason?: string; status?: number};
export type Submission = {
  scope: string; id: string; team: string; operation: string; uuid: string; action: string;
  body: Shared; result?: Refusal & {conflicts?: Values}; state: 'pending'|'confirmed'|'blocked'|'conflict';
};
export type Sync = {
  imageRevision: string;
  workspaces: Record<string, {state?:string; changedAt?:number}>;
  submissions: Submission[];
  damaged: string[];
};
type Identification = {name: string; resolve: (name: string) => void};
// Undo works while a discard waits. After that it is finishing, or it failed and the edit stays.
export type Discard = {state: 'waiting'; timer: number} | {state: 'finishing'} | {state: 'failed'};
type State = {data?: Data; sync: Sync; lost?: boolean; refusing?: boolean; identification?: Identification; error?: boolean; discards: Record<string,Discard>};
let state: State = {sync: {imageRevision:'', workspaces:{}, submissions:[], damaged:[]}, discards: {}};
let drafts: Drafts;
const listeners = new Set<() => void>();
function publish(update: Partial<State>) {
  state = { ...state, ...update };
  listeners.forEach(listener => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const usePanel = () => useSyncExternalStore(subscribe, () => state);

const submissionScope = (change: {project:string}) => change.project.split(':')[1];
const terminal = (error: unknown) => error instanceof Error && 'status' in error && [400,403,409,413].includes(Number(error.status));

function handOff(scope: string, operation?: string) {
  return drafts.sequence(scope, async () => {
    for (const change of drafts.submissions()) {
      if (change.error || submissionScope(change) !== scope) continue;
      try {
        const result: Submission = await post(endpoint, { action: 'submit', change });
        drafts.acknowledged(change.operation);
        replace(result);
        if (change.operation === operation) return result;
      } catch (error) {
        if (!terminal(error)) throw error;
        // The caller still holds this edit and shows the refusal next to it.
        if (change.operation === operation) {
          drafts.acknowledged(operation);
          throw error;
        }
        const {message, status, reason} = error as Error & Refusal;
        drafts.reject(change, {error: message, reason: refusalReason({error: message, status, reason}, change.changes)});
      }
    }
    return { state: 'pending' };
  });
}

function replace(entry: Submission, remove = false) {
  const submissions = state.sync.submissions.filter(s => s.id !== entry.id || s.scope !== entry.scope);
  if (!remove && entry.state !== 'confirmed') submissions.push(entry);
  publish({sync: {...state.sync, submissions}});
}

export async function submitShared(body: Omit<Shared,'operation'> & {replace?:string; replacesOperation?:string}) {
  const change = { ...body, operation: crypto.randomUUID() };
  drafts.enqueue(change);
  try {
    const result = await handOff(submissionScope(change), change.operation);
    return { ...result, operation: change.operation };
  } catch (error) {
    if (terminal(error)) throw error;
    return { state: 'pending', operation: change.operation };
  } finally {
    publish({});
  }
}

const save: Save = async (change, target) => {
  const data = state.data!;
  const workspace = data.workspace(target.scope);
  const body = projectWrite(change, target, workspace);
  if (body.team && !body.writer) {
    if (state.identification) throw new Error('Finish entering your name first.');
    const destination = data.workspaceLabel(target.scope) ?? 'your team';
    const name = await new Promise<string>(resolve => publish({identification: {name: destination, resolve}}));
    if (!name) throw new Error('Enter your name to share with the team.');
    body.writer = (await post('/api/projects', {action:'identify', name, team: body.team, project: body.project})).writer;
    if (workspace && workspace.version === body.team) workspace.writer = body.writer;
  }
  if (body.team) return submitShared(body);
  const image = change.action === 'logo' || change.action === 'avatar';
  const saved = await post('/api/projects', image ? {...body, operation:crypto.randomUUID()} : body);
  if (image) {
    images.postMessage('changed');
    await update();
  } else void update().catch(() => publish({lost:true}));
  return saved;
};

const images = new BroadcastChannel('project-images:' + profile);
images.onmessage = () => void update().catch(() => publish({lost:true}));

let request = 0;
async function update() {
  const id = ++request;
  const activity = agents && params.get('bucket') === 'activity' && params.get('project');
  const url = new URL('/api/projects', location.origin);
  if (activity) url.searchParams.set('activity', activity);
  if (params.get('shared') === '1' && params.has('item') && params.has('scope')) {
    url.searchParams.set('shared', params.get('item')!);
    url.searchParams.set('scope', params.get('scope')!);
  }
  const response = await fetch(url, {headers});
  if (!response.ok) throw new Error('Could not load projects.');
  const result = await response.json();
  if (request === id) publish({data: projectData(result)});
}

async function refresh(scope: string) {
  const version = state.data?.workspace(scope)?.version;
  if (version) await post(endpoint, {action:'refresh', scope, version});
}

let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    const scopes = new Set<string>(drafts.submissions().filter(change => !change.error).map(submissionScope));
    const handed = await Promise.allSettled([...scopes].map(scope => handOff(scope)));
    const refusing = handed.some(result => result.status === 'rejected');
    const previous = state.sync;
    const response = await fetch(endpoint, {headers});
    if (!response.ok) throw new Error();
    const sync: Sync = await response.json();
    if (refusing !== Boolean(state.refusing)) publish({refusing});
    if (previous !== state.sync || !state.lost && JSON.stringify(previous) === JSON.stringify(sync)) return;
    // A scheduled workspace has no completed read yet. Its checkout may still be switching revisions.
    const completed = Object.entries(sync.workspaces).some(([scope,job]) =>
      job.changedAt && job.changedAt !== previous.workspaces[scope]?.changedAt);
    const imagesChanged = state.data?.imageRevision !== sync.imageRevision;
    if (state.lost || completed || imagesChanged || JSON.stringify(previous.submissions) !== JSON.stringify(sync.submissions)) await update();
    publish({sync, lost:false});
  } catch {
    publish({lost:true});
  } finally {
    polling = false;
  }
}

export async function wake(scope?: string) {
  if (!state.data) return;
  const active = scope ?? state.data.activeScope;
  const results = await Promise.allSettled((active ? [active] : Object.keys(state.data.workspaces)).map(refresh));
  await poll();
  if (results.some(r => r.status === 'rejected')) publish({lost:true});
}

export async function load() {
  try {
    drafts = await projectDrafts(profile);
    await update();
  } catch {
    publish({error:true});
    return;
  }
  const resume = () => void wake();
  addEventListener('focus', resume);
  addEventListener('online', resume);
  addEventListener('pageshow', event => { if (event.persisted) resume(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
  setInterval(() => { if (!document.hidden) void poll(); }, 1500);
  addEventListener('beforeunload', event => {
    if (document.querySelector('[data-dirty]')) event.preventDefault();
  });
  resume();
}

export const context = (data: Data) => ({...data, drafts, save});

export function Identify({request}: {request: Identification}) {
  const finish = (name: string) => {
    publish({identification: undefined});
    request.resolve(name);
  };
  return <Modal title="Share with team" open onClose={() => finish('')}>
    <form className="identity-form" onSubmit={event => {
      event.preventDefault();
      finish(String(new FormData(event.currentTarget).get('name')).trim());
    }}>
      <label>What name should {request.name} see on your edits and comments?
        <input name="name" required autoComplete="name"/>
      </label>
      <div className="actions justify-end">
        <button type="button" onClick={() => finish('')}>Cancel</button><button className="primary">Continue</button>
      </div>
    </form>
  </Modal>;
}

export async function resolve(entry: Submission, action: 'dismiss'|'retry') {
  const {scope,id,operation} = entry;
  const result = await post(endpoint, {action,scope,id,operation});
  if (action === 'dismiss') replace(entry, true);
  else replace(result);
}

export async function resend(change: Shared) {
  drafts.enqueue(change);
  publish({});
  await handOff(submissionScope(change));
  publish({});
}

export function forget(operation: string) {
  drafts.acknowledged(operation);
  publish({});
}

// Resolves once the workspace reports the attempt, or after a few seconds without a report.
export async function retryWorkspace(scope: string) {
  const reported = () => state.sync.workspaces[scope]?.changedAt;
  const before = reported();
  await wake(scope);
  for (let wait = 0; wait < 6 && reported() === before; wait++) {
    await new Promise(next => setTimeout(next, 500));
    await poll();
  }
}

function setDiscard(key: string, next?: Discard) {
  const {[key]: _, ...discards} = state.discards;
  publish({discards: next ? {...discards, [key]: next} : discards});
}

export function discard(key: string, finish: () => Promise<void>) {
  const timer = window.setTimeout(async () => {
    setDiscard(key, {state: 'finishing'});
    try {
      await finish();
      setDiscard(key);
    } catch { setDiscard(key, {state: 'failed'}); }
  }, 6000);
  setDiscard(key, {state: 'waiting', timer});
}

export function undoDiscard(key: string) {
  const current = state.discards[key];
  if (current?.state !== 'waiting') return;
  clearTimeout(current.timer);
  setDiscard(key);
}
