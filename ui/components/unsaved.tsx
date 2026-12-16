import { Popover } from '@base-ui/react/popover';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { buckets, itemFor, refusalReason } from '../project-model.mjs';
import { Picker } from './controls';
import { Icon, type IconName } from './icons';
import { path, recordPath, useProjects, type Data, type Drafts, type RecordItem, type Values } from './model';
import { Kind, Mark, Portrait } from './rows';
import { Status, statusLabel, statusOptions } from './status';
import { discard, forget, resend, resolve, retryWorkspace, submitShared, undoDiscard, usePanel,
  type Refusal, type Shared, type Submission, type Sync } from './sync';

type Fix = 'status' | 'assignee' | 'edit' | 'retry' | 'image' | 'connect';
type Edit = {
  key: string; state: 'failed' | 'conflict' | 'waiting'; scope: string; body: Shared; entry?: Submission;
  item?: RecordItem; project: string; changes: Values; title: string; place?: string; href: string; what: string; why: string; fix?: Fix; text?: string;
};
type Issue = {key: string; icon: IconName; label: string; title: string; text: string; scope?: string; held?: number; retry?: boolean; connect?: boolean};

const labels: Record<string,string> = {title:'Title', description:'Description', project:'Project', bucket:'Filed in',
  plan:'Plan', kind:'Kind', status:'Status', assignee:'Assignee', executor:'Executor'};
const long = (key: string) => key === 'title' || key === 'description';
const count = (n: number) => n === 1 ? '1 edit' : n + ' edits';
const nouns: Record<string,string> = {comment:'Comment', logo:'Logo', avatar:'Avatar'};
const imageEdit = (body: Shared) => body.action === 'logo' || body.action === 'avatar';

function display(data: Data, key: string, value: string | null) {
  if (!value) return 'None';
  if (key === 'status') return statusLabel(value);
  if (key === 'project') return data.projectFor(data.resolveProject(value))?.name ?? 'Unavailable project';
  return key === 'bucket' ? buckets[value as keyof typeof buckets] ?? value : value;
}

const explanations: Record<string,string> = {
  status: 'Oner has no status with that name.',
  assignee: 'No one with that name is in People.',
  file: 'An attached file changed before it was sent. Add the file again.',
  access: 'The workspace connection changed while it was sending.',
  missing: 'It is no longer in the workspace.',
  moved: 'It moved to another project first.',
};
const teamProject = (item?: RecordItem) => item?.teamCopy ? item.teamProject : item?.project;
const explain = (reason: string, error = '') =>
  explanations[reason] ?? (error === 'Invalid field.' ? 'One of its values isn’t accepted.' : error);

function remedy(data: Data, body: Shared, refusal: Refusal, item?: RecordItem): [string, Fix?] {
  const reason = refusalReason(refusal, body.changes);
  const workspace = data.workspace(body.project.split(':')[1]);
  const why = explain(reason, refusal.error);
  const project = data.resolveProject(body.project);
  const places = [project, teamProject(item)];
  if (!workspace || workspace.readOnly || places.some(id => id && !data.projectFor(id)?.shared)) {
    return ['This device can’t save to its workspace now.', 'connect'];
  }
  if (reason === 'missing' || !item && ['edit','comment'].includes(body.action)) return [explanations.missing];
  const same = workspace.version === body.team && (!workspace.writer || workspace.writer === body.writer);
  const temporary = reason === 'access' || reason === 'workspace';
  // The team takes an image only under the project's current id, and a merge changed it.
  if (same && temporary && !(imageEdit(body) && project !== body.project)) return [why, 'retry'];
  if (imageEdit(body)) return [why, 'image'];
  return [why, same && (reason === 'status' || reason === 'assignee') ? reason : 'edit'];
}

function readEdit(data: Data, body: Shared, state: Edit['state'], refusal: Refusal, entry?: Submission): Edit {
  const scope = body.project.split(':')[1];
  const item = itemFor(data.originals, body.uuid, scope) as RecordItem | undefined;
  const projectId = data.resolveProject(body.project);
  const project = data.projectFor(projectId);
  const changes: Values = {...body.changes, ...(body.changes?.project && {project:data.resolveProject(body.changes.project)})};
  const keys = Object.keys(changes);
  const fields = keys.map((key,i) => (i ? labels[key]?.toLowerCase() : labels[key]) + (long(key) ? '' : ' “' + display(data,key,changes[key]) + '”'));
  const created = body.action === 'create', image = imageEdit(body);
  const [why, fix] = state === 'failed' ? remedy(data, body, refusal, item) : ['', undefined];
  return {
    key: entry ? scope + entry.id : body.operation, state, scope, body, entry, item, changes, why, fix,
    project: body.action === 'comment' ? teamProject(item) ?? projectId : projectId,
    title: created ? body.title! : body.action === 'avatar' ? body.writer : item?.title ?? (image && project?.name || 'Unavailable record'),
    href: body.action === 'avatar' ? '/?view=settings' : created || image ? path({project: projectId}) :
      recordPath(item ?? {uuid: body.uuid, scope}, item?.teamCopy || item?.localCopy),
    what: created ? 'New ' + body.kind : nouns[body.action] ?? [fields.slice(0,-1).join(', '), fields.at(-1)].filter(Boolean).join(' and '),
    text: created ? body.description : body.text ?? keys.filter(long).map(key => changes[key]).join('\n\n'),
  };
}

function readIssues(data: Data, sync: Sync, lost: boolean | undefined, refusing: boolean | undefined, waiting: Edit[]) {
  const held = (edits: Edit[]) => edits.length ? count(edits.length) + (edits.length === 1 ? ' is' : ' are') + ' kept on this device and will send' :
    'New edits are kept on this device and will send';
  const issues: Issue[] = [];
  const stopped: Issue[] = [];
  const scopes = Object.keys(data.workspaces);
  if (data.warning) issues.push({key:'warning', icon:'alert', label:'Check projects', title:'Check your projects', text:data.warning});
  if (sync.damaged.length) {
    const names = sync.damaged.map(scope => data.workspaceLabel(scope)).filter(Boolean).join(', ');
    issues.push({key:'damaged', icon:'damaged', label:'Unreadable edits', title:'Some unsent edits can’t be read',
      text:'The file that keeps them is damaged. New edits' + (names && ' to ' + names) + ' wait on this device until it is fixed.' +
        (scopes.length > 1 ? ' Other workspaces still send.' : '')});
  }
  const stranded = waiting.filter(edit => !data.workspace(edit.scope));
  if (stranded.length) issues.push({key:'stranded', icon:'blocked', label:'Sync stopped', connect:true,
    title:stranded.length === 1 ? 'An edit has no connected workspace' : 'Some edits have no connected workspace',
    text:held(stranded) + ' when its workspace is connected again.'});
  if (lost) {
    stopped.push({key:'lost', held:waiting.length, icon:'stopped', label:'Oner isn’t running', title:'Oner isn’t running',
      text:held(waiting) + ' when you start it again. Run oner in a terminal.'});
    return {issues, stopped};
  }
  if (refusing) issues.push({key:'refusing', icon:'alert', label:'Edits aren’t sending', title:'Oner can’t take new edits now',
    text:held(waiting.filter(edit => !edit.entry)) + ' when it can. If this stays, restart Oner.'});
  const offline = scopes.filter(scope => sync.workspaces[scope]?.state === 'offline');
  const unreachable = (key: string, title: string, edits: Edit[]) => stopped.push({key, icon:'offline', label:'Offline', title, held:edits.length,
    text:held(edits) + ' when the connection is back.'});
  if (offline.length && offline.length === scopes.length) unreachable('offline', 'You’re offline', waiting);
  else for (const scope of offline) unreachable('offline' + scope, data.workspaceLabel(scope) + ' is offline', waiting.filter(edit => edit.scope === scope));
  for (const scope of scopes) {
    // A damaged file stops its workspace too, and it already has an entry.
    if (sync.workspaces[scope]?.state !== 'blocked' || sync.damaged.includes(scope)) continue;
    const name = data.workspaceLabel(scope);
    issues.push({key:'blocked' + scope, icon:'blocked', label:'Sync stopped', scope, retry:true, connect:true,
      title:name ? 'The ' + name + ' workspace stopped syncing' : 'Edits stopped syncing', text:'Check its connection in Workspace, then retry.'});
  }
  return {issues, stopped};
}

function summary(open: Edit[], issues: Issue[], stopped: Issue[], held: number) {
  if (open.length && issues.length) return open.length + issues.length + ' sync problems';
  if (open.some(edit => edit.state !== 'conflict')) return count(open.length) + ' didn’t save';
  if (open.length) return count(open.length) + (open.length === 1 ? ' needs' : ' need') + ' your choice';
  if (issues.length) return issues.length === 1 ? issues[0].label : issues.length + ' sync problems';
  return stopped.length ? stopped[0].label + (held ? ' · ' + held + ' waiting' : '') : '';
}

function useUnsaved() {
  const data = useProjects();
  const {sync, lost, refusing, discards} = usePanel();
  const outgoing: (Shared & Refusal & {replace?: string})[] = data.drafts.submissions();
  const replaced = new Set(outgoing.map(change => !change.error && change.replace));
  const edits = [
    ...sync.submissions.filter(entry => !replaced.has(entry.id)).map(entry => readEdit(data, entry.body,
      entry.state === 'conflict' ? 'conflict' : entry.state === 'blocked' ? 'failed' : 'waiting', entry.result ?? {}, entry)),
    ...outgoing.map(({error, reason, ...body}) => readEdit(data, body, error ? 'failed' : 'waiting', {error, reason})),
  ];
  for (const edit of edits) {
    if (edits.some(other => other.title === edit.title && other.scope !== edit.scope)) edit.place = data.workspaceLabel(edit.scope);
  }
  const failed = edits.filter(edit => edit.state !== 'waiting')
    .sort((a,b) => Number(b.state === 'conflict') - Number(a.state === 'conflict'));
  const waiting = edits.filter(edit => edit.state === 'waiting');
  const open = failed.filter(edit => !discards[edit.key] || discards[edit.key].state === 'failed');
  const {issues, stopped} = readIssues(data, sync, lost, refusing, waiting);
  const held = stopped.reduce((sum,issue) => sum + (issue.held ?? 0), 0);
  return {failed, waiting, open, issues, stopped, held, label:summary(open, issues, stopped, held)};
}

// The shapes the record editor and the composer read back.
function draftsOf({body, project, item, changes}: Edit, keys?: string[]): {surface: string; target: string; values: Record<string,string>; before?: Record<string,string>}[] {
  if (body.action === 'create' || body.action === 'comment') {
    const create = body.action === 'create';
    const text = create ? [body.title, body.description].filter(Boolean).join('\n') : body.text!;
    return [{surface:'composer', target:create ? project : body.uuid,
      values:{text, mode:create ? body.kind! : 'comment', projectId:project, uuid:crypto.randomUUID()}}];
  }
  if (body.action !== 'edit') return [];
  return ['Save changes','Save details'].flatMap(surface => {
    const own = Object.keys(changes).filter(key => long(key) === (surface === 'Save changes') && (!keys || keys.includes(key)));
    const pick = (from: Values = {}) => Object.fromEntries(own.map(key => [key, from[key] ?? '']));
    return own.length ? [{surface, target:body.uuid, values:pick(changes),
      // A move starts from where the record is now. Other fields keep the text the writer saw.
      before:pick({...body.before, ...(item && changes.project && {project:teamProject(item)!})})}] : [];
  });
}

function keepCopy(drafts: Drafts, edit: Edit, keys?: string[]) {
  const {team, operation} = edit.body;
  for (const {surface, target, values, before} of draftsOf(edit, keys)) {
    drafts.saveCopy([edit.scope, team, target, false, surface], operation,
      {values:{...values, ...(surface === 'composer' && {version:team})}, before});
  }
}

async function drop({entry, body}: Edit) {
  if (entry) await resolve(entry, 'dismiss');
  else forget(body.operation);
}

function reopen(drafts: Drafts, edit: Edit, version: string) {
  // The reader can refuse to leave a page with a draft, and its form then overwrites the reopened text.
  if (document.querySelector('[data-dirty]')) keepCopy(drafts, edit);
  for (const {surface, target, values, before} of draftsOf(edit)) {
    const address = [edit.scope, version, target, false, surface];
    const current = drafts.read(address);
    if (current) drafts.saveCopy(address, crypto.randomUUID(), current);
    drafts.save(address, {values:{...values, ...(surface === 'composer' && {version})}, before});
  }
}

async function choose(edit: Edit, key: 'status' | 'assignee', value: string) {
  const {operation, ...body} = edit.body;
  await submitShared({...body, changes:{...body.changes, [key]:value}, before:{...body.before, [key]:edit.item![key] ?? null}});
  // The panel drops an older refusal itself once the same fields are saved.
  await drop(edit).catch(() => {});
}

function useAction() {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const run = async (task: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await task(); } catch (e) {
      const refusal = e as Error & Refusal;
      setError(refusal.status ? explain(refusalReason({...refusal, error:refusal.message}), refusal.message) : 'Oner isn’t answering. The edit is still here.');
    } finally { setBusy(false); }
  };
  return {busy, run, setError, alert:error && <p role="alert">{error}</p>};
}

function Conflict({edit}: {edit: Edit}) {
  const data = useProjects();
  const {drafts} = data;
  const {busy, run, setError, alert} = useAction();
  const name = useId();
  const {body} = edit, entry = edit.entry!, conflicts = entry.result!.conflicts!;
  const address = [entry.scope, entry.id, entry.operation, 'conflict'];
  const [picks,setPicks] = useState<Record<string,string>>(() => drafts.read(address)?.values ?? {});
  async function save() {
    const changes = {...body.changes}, before = {...body.before}, left: string[] = [];
    for (const [key,current] of Object.entries(conflicts)) {
      if (picks[key] === 'team') { delete changes[key]; delete before[key]; left.push(key); }
      else before[key] = current;
    }
    if (left.length) keepCopy(drafts, edit, left);
    const {operation, ...rest} = body;
    if (Object.keys(changes).length) await submitShared({...rest, changes, before, replace:entry.id, replacesOperation:operation});
    else await drop(edit);
    drafts.save(address, null);
  }
  const keys = Object.keys(conflicts);
  return <form onSubmit={event => { event.preventDefault(); void run(save); }}>
    {keys.map(key => <fieldset key={key} data-long={long(key) || undefined}>
      <legend>{labels[key] ?? key}</legend>
      {(['team','mine'] as const).map(side => {
        const value = side === 'team' ? conflicts[key] : body.changes![key];
        return <label key={side}>
          <input type="radio" name={name + key} required checked={picks[key] === side} onChange={() => {
            const values = {...picks, [key]:side};
            setPicks(values);
            try { drafts.save(address, {values}); } catch { setError('Could not keep these choices on this device.'); }
          }}/>
          <span className="side">{side === 'team' ? 'Team' : 'Yours'}</span>
          <span className="value">{key === 'status' && value && <Status value={value}/>}{display(data,key,value)}</span>
        </label>;
      })}
    </fieldset>)}
    {alert}
    <button className="primary" aria-disabled={busy} disabled={keys.some(key => !picks[key])}>{keys.length > 1 ? 'Save choices' : 'Save choice'}</button>
  </form>;
}

function Remedies({edit}: {edit: Edit}) {
  const {drafts, roster, workspace} = useProjects();
  const {busy, run, alert} = useAction();
  const {fix, body, entry} = edit;
  return <>
    {alert}
    <div className="remedies" aria-busy={busy}>
      {(fix === 'status' || fix === 'assignee') && <Picker label={'Choose ' + fix} missing={'Choose ' + fix} value="" disabled={busy}
        options={fix === 'status' ? statusOptions('To do') : Object.fromEntries(roster(edit.scope).map(person => [person,person]))}
        separateAt={fix === 'status' ? 'Backlog' : undefined} icon={fix === 'status' ? key => key && <Status value={key}/> : undefined}
        onChange={value => void run(() => choose(edit, fix, value))}/>}
      {fix === 'retry' && <button type="button" aria-disabled={busy} onClick={() => run(() => entry ? resolve(entry, 'retry') : resend(body))}>Retry</button>}
      {fix === 'edit' && <button type="button" aria-disabled={busy} onClick={() => run(async () => {
        reopen(drafts, edit, workspace(edit.scope)!.version);
        await drop(edit);
        location.assign(edit.href);
      })}>Edit again</button>}
      {fix === 'image' && <a href={edit.href}>{body.action === 'logo' ? 'Open project' : 'Open profile'}</a>}
      {fix === 'connect' && <a href="/?view=workspace">Open Workspace</a>}
      <button type="button" className="quiet" aria-disabled={busy} onClick={() => {
        if (!busy) discard(edit.key, async () => { keepCopy(drafts, edit); await drop(edit); });
      }}>Discard</button>
    </div>
  </>;
}

function EditEntry({edit}: {edit: Edit}) {
  const {discards} = usePanel();
  const {body, item, state} = edit;
  const discarding = discards[edit.key];
  const discarded = discarding && discarding.state !== 'failed';
  const actions = useRef<HTMLDivElement>(null);
  const previous = useRef(discarded);
  useEffect(() => {
    if (previous.current !== discarded && document.activeElement === document.body) {
      [...actions.current!.querySelectorAll('button')].at(-1)?.focus({preventScroll:true});
    }
    previous.current = discarded;
  }, [discarded]);
  const record = item ?? (body.action === 'create' && {kind:body.kind!, title:edit.title});
  return <li>
    <span className="art">{record ? <Kind item={record} size={21}/> : body.action === 'avatar' ? <Portrait name={body.writer}/> :
      imageEdit(body) ? <Mark id={body.project}/> : <Icon name="unknown" size={20}/>}</span>
    <div ref={actions}>
      <a className="name" href={edit.href}>{edit.title}</a>
      {edit.place && <small>{edit.place}</small>}
      {discarded ? <p className="undo" role="status">Discarded
        {discarding.state === 'waiting' && <button type="button" onClick={() => undoDiscard(edit.key)}>Undo</button>}</p> : <>
        {state === 'conflict' ? <p>The team changed this {item?.kind ?? 'record'} while you were editing it. Choose what to keep.</p> :
          <p><b>{edit.what}</b> {state === 'waiting' ? 'is waiting to send.' : 'didn’t save. ' + edit.why}</p>}
        {discarding && <p role="alert">Could not discard it. The edit is still here.</p>}
        {state === 'conflict' && <Conflict edit={edit} key={body.operation}/>}
        {state !== 'conflict' && edit.text && <div className="text" tabIndex={0} role="group" aria-label={edit.what}>{edit.text}</div>}
        {state === 'failed' && <Remedies edit={edit}/>}
      </>}
    </div>
  </li>;
}

function IssueEntry({issue}: {issue: Issue}) {
  const {busy, run, setError, alert} = useAction();
  return <li>
    <span className="art"><Icon name={issue.icon} size={20}/></span>
    <div>
      <span className="name">{issue.title}</span>
      <p>{issue.text}</p>
      {alert}
      {(issue.retry || issue.connect) && <div className="remedies" aria-busy={busy}>
        {issue.retry && <button type="button" aria-disabled={busy} onClick={() => run(async () => {
          await retryWorkspace(issue.scope!);
          setError('It still can’t sync.');
        })}>Retry</button>}
        {issue.connect && <a className={issue.retry ? 'quiet' : undefined} href="/?view=workspace">Open Workspace</a>}
      </div>}
    </div>
  </li>;
}

export function Unsaved() {
  const {failed, waiting, open, issues, stopped, held, label:problem} = useUnsaved();
  const [active,setActive] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const discarding = failed.length > open.length;
  const settled = !problem && !discarding && !waiting.length;
  const label = problem || (active ? discarding ? 'Discarded' : waiting.length ? 'Sending…' : 'All saved' : '');
  useEffect(() => {
    if (problem || discarding) { setActive(true); return; }
    if (!active || !settled) return;
    const timer = setTimeout(() => {
      if (document.activeElement?.closest('.unsaved, .unsaved-list')) document.querySelector<HTMLElement>('.brand')!.focus({preventScroll:true});
      setActive(false);
    }, 2500);
    return () => clearTimeout(timer);
  }, [problem, discarding, settled, active]);
  // An action can remove the button that had focus.
  const shown = [...failed, ...issues, ...stopped, ...waiting].map(entry => entry.key).join();
  useEffect(() => {
    if (document.activeElement === document.body) popup.current?.focus({preventScroll:true});
  }, [shown]);
  const total = open.length + issues.length;
  return <>
    <span className="sr-only" role="status">{label}</span>
    {label && <Popover.Root>
      <Popover.Trigger className="unsaved" data-danger={total ? '' : undefined} aria-label={label}>
        {problem ? <Icon name={open.length ? 'alert' : (issues[0] ?? stopped[0]).icon} size={17}/> : <Check size={16}/>}
        <span className="label">{label}</span>
        <span className="count" aria-hidden="true">{problem && (total || held || '')}</span>
        <ChevronDown size={14}/>
      </Popover.Trigger>
      <Popover.Portal><Popover.Positioner className="overlay" sideOffset={8} collisionPadding={12}>
        <Popover.Popup ref={popup} className="unsaved-list" aria-label={label}>
          <ul>
            {failed.map(edit => <EditEntry key={edit.key} edit={edit}/>)}
            {[...issues, ...stopped].map(issue => <IssueEntry key={issue.key} issue={issue}/>)}
            {waiting.map(edit => <EditEntry key={edit.key} edit={edit}/>)}
          </ul>
          {!shown && <p>All edits are saved.</p>}
        </Popover.Popup>
      </Popover.Positioner></Popover.Portal>
    </Popover.Root>}
  </>;
}
