import { useState, useSyncExternalStore } from 'react';
import { buckets, itemFor, projectWrite } from '../project-model.mjs';
import { projectDrafts } from '../project-drafts.js';
import { agents, params, projectData, recordPath, useProjects, type Change, type Data, type Drafts, type Save, type Values } from './model';
import { Modal, Summary } from './controls';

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
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

type Submission = {
  scope: string; id: string; team: string; operation: string; uuid: string; action: string;
  body: Change; result?: {conflicts?: Values; error?: string}; state: 'pending'|'confirmed'|'blocked'|'conflict';
};
type Sync = {
  imageRevision: string;
  workspaces: Record<string, {state?:string; changedAt?:number}>;
  submissions: Submission[];
  damaged: string[];
};
type Identification = {name: string; resolve: (name: string) => void};
type State = {data?: Data; sync: Sync; lost?: boolean; identification?: Identification; error?: boolean};
let state: State = {sync: {imageRevision:'', workspaces:{}, submissions:[], damaged:[]}};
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
        drafts.reject(change, (error as Error).message);
        if (change.operation === operation) throw error;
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

async function submitShared(body: Change & {project:string; replace?:string; replacesOperation?:string}) {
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
    await Promise.allSettled([...scopes].map(scope => handOff(scope)));
    const previous = state.sync;
    const response = await fetch(endpoint, {headers});
    if (!response.ok) throw new Error();
    const sync: Sync = await response.json();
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

function Conflict({entry}: {entry: Submission}) {
  const {projectFor} = useProjects();
  const {body, result} = entry;
  const [address] = useState(() => [entry.scope, entry.id, entry.operation, 'conflict']);
  const [selection, setSelection] = useState<Record<string,string>>(() => drafts.read(address)?.values ?? {});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const labels: Record<string,string> = {title:'Title', description:'Description', project:'Project', bucket:'Filed in',
    plan:'Plan', kind:'Kind', status:'Status', assignee:'Assignee', executor:'Executor'};
  const display = (key: string, value: string | null) => value === null ? 'Unset' :
    key === 'project' ? projectFor(value)?.name ?? 'Unavailable project' :
    key === 'bucket' ? buckets[value as keyof typeof buckets] : value;
  function copy() {
    try {
      for (const label of ['Save changes', 'Save details']) {
        const before: Values = {}, values: Values = {};
        for (const [key, value] of Object.entries(body.changes!)) {
          if (['title','description'].includes(key) !== (label === 'Save changes')) continue;
          before[key] = body.before![key] ?? '';
          values[key] = value ?? '';
        }
        if (Object.keys(values).length) drafts.saveCopy([entry.scope, entry.team, entry.uuid, false, label], entry.operation, {before, values});
      }
      setMessage('Available under Recover a draft');
    } catch { setMessage('Could not keep a copy on this device'); }
  }
  return <form inert={busy} onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const changes = {...body.changes}, before = {...body.before};
    for (const [key, current] of Object.entries(result!.conflicts!)) {
      if (selection[key] === 'team') { delete changes[key]; delete before[key]; }
      else before[key] = current;
    }
    try {
      if (Object.keys(changes).length) {
        await submitShared({...body, project:body.project!, changes, before, replace:entry.id, replacesOperation:entry.operation});
      } else {
        await resolve(entry,'dismiss');
      }
      drafts.save(address,null);
    } catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }}>
    {Object.entries(result!.conflicts!).map(([key,current]) => <fieldset key={key}>
      <legend>{labels[key] ?? key}</legend>
      {(['team','mine'] as const).map(value => <label key={value}>
        <input type="radio" name={key} value={value} required checked={selection[key] === value} onChange={() => {
          const values = {...selection,[key]:value};
          setSelection(values);
          try { drafts.save(address,{values}); } catch { setMessage('Could not keep these choices on this device.'); }
        }}/>
        <span>{value === 'team' ? 'Team version' : 'Your version'}</span>
        <span className="sync-value">{display(key, value === 'team' ? current : body.changes![key])}</span>
      </label>)}
    </fieldset>)}
    <div className="actions"><button className="primary">Apply choices</button>
      <button type="button" onClick={copy}>Keep a private copy</button><span role="status">{message}</span></div>
  </form>;
}

async function resolve(entry: Submission, action: 'dismiss'|'retry') {
  const {scope,id,operation} = entry;
  const result = await post(endpoint, {action,scope,id,operation});
  if (action === 'dismiss') replace(entry, true);
  else replace(result);
}

function submittedText(body: Change) {
  return Object.values(body.changes ?? {text: body.text ?? body.title, description:body.description}).filter(value => value != null).join('\n\n');
}

function ChangeNotice({entry}: {entry: Submission}) {
  const {items,item,workspace} = useProjects();
  const target = itemFor(items, entry.uuid, entry.scope);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const image = entry.action === 'logo' || entry.action === 'avatar';
  const active = item && item === target;
  if (!active && entry.state === 'pending' && entry.action !== 'create') return null;
  const title = entry.state === 'conflict' ? 'Review changes' : entry.state === 'blocked' ? 'Change needs attention' : 'Waiting to sync';
  return <details>
    <Summary>{[title,workspace(entry.scope)?.name,image ? entry.action : target?.title].filter(Boolean).join(' · ')}</Summary>
    {!active && target && <a href={recordPath(target)}>Open record</a>}
    {entry.state === 'conflict' ? <Conflict entry={entry} key={entry.operation}/> : <>
      <p role="alert">{error || entry.result?.error}</p>
      {!image && <textarea readOnly aria-label="Submitted text" value={submittedText(entry.body)}/>}
      {entry.state === 'blocked' && <div className="actions">{(['retry','dismiss'] as const).map(action =>
        <button key={action} disabled={busy} onClick={async () => {
          setBusy(true);
          try { await resolve(entry,action); } catch (e) { setError((e as Error).message); }
          finally { setBusy(false); }
        }}>{action === 'retry' ? 'Retry' : 'Dismiss'}</button>)}</div>}
    </>}
  </details>;
}

export function Notices() {
  const {sync, lost} = usePanel();
  const {workspace, activeScope, warning} = useProjects();
  const overview = !['item','project','person'].some(key => params.has(key));
  const applies = (scope: string) => overview || scope === activeScope;
  const outgoing = drafts.submissions().filter(change => applies(submissionScope(change)));
  const entries = sync.submissions.filter(entry => applies(entry.scope));
  const count = outgoing.filter(change => !change.error).length + entries.filter(entry => entry.state === 'pending').length;
  return <div id="notices">
    {warning && <p role="alert" id="warning">{warning}</p>}
    <section id="sync-status" aria-label="Workspace sync">
      {lost && <p role="status">Panel unavailable. Changes stay on this device until it reconnects.</p>}
      {sync.damaged.some(applies) && <p role="alert">Could not read one workspace’s saved submissions. Other workspaces can still sync.</p>}
      {Object.entries(sync.workspaces).map(([scope,job]) => applies(scope) && workspace(scope) && ['offline','blocked'].includes(job.state ?? '') &&
        <p role="status" key={scope}>{workspace(scope)!.name}{job.state === 'offline' ? ' offline. Oner will retry.' : ' sync needs attention. Check the workspace and retry.'}</p>)}
      {!!count && <p role="status">{count === 1 ? 'One change waiting to sync' : count + ' changes waiting to sync'}</p>}
      {entries.map(entry => <ChangeNotice key={entry.scope+entry.id} entry={entry}/>)}
      {outgoing.filter(change => change.error).map(change => <details key={change.operation}>
        <Summary>Change needs attention</Summary><p role="alert">{change.error}</p>
        <textarea readOnly aria-label="Submitted text" value={submittedText(change)}/>
        <button onClick={() => { drafts.acknowledged(change.operation); publish({}); }}>Dismiss</button>
      </details>)}
    </section>
  </div>;
}
