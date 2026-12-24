// A project's details: who sees it, what it is for, its links, and the rules its agents follow.
import { useEffect, useState } from 'react';
import { Picker, useSend } from './controls';
import { ImageButton } from './images';
import { cap, placePath, useProjects, type Project, type Rule, type Workspace } from './model';
import { ruling } from '../project-model.mjs';
import { External, Mark, ProjectRow } from './rows';
import { request } from './settings-api';
import { Cover, seat, useShelf, type Node } from './shelf';
import { navigate, organize } from './store';

// The Oner Cloud workspace this page can write to, when one is signed in.
function useCloud() {
  const {workspaces} = useProjects();
  return Object.values(workspaces).find(w => w.members && !w.readOnly);
}

// Who may see a team project. The value lists the other members; the cloud always adds the writer.
function Access({cloud,value,onChange}: {cloud: Workspace; value: string[] | null; onChange: (value: string[] | null) => void}) {
  const others = (cloud.members ?? []).filter(m => m.id !== cloud.memberId);
  const [mode,setMode] = useState(value === null ? 'everyone' : value.length ? 'people' : 'me');
  return <div className="access">
    <Picker label="Who can see it" value={mode} options={{me:'Visible to me only', people:'Visible to me and people I choose', everyone:'Visible to everyone in ' + cloud.name}}
      onChange={next => { setMode(next); onChange(next === 'everyone' ? null : next === 'me' ? [] : value ?? []); }}/>
    {mode === 'people' && others.map(m => <label key={m.id}>
      <input type="checkbox" checked={!!value?.includes(m.id)}
        onChange={event => onChange(event.target.checked ? [...(value ?? []), m.id] : (value ?? []).filter(id => id !== m.id))}/>
      {m.name}
    </label>)}
  </div>;
}

export function NewProject({done}: {done: () => void}) {
  const cloud = useCloud();
  const [name,setName] = useState('');
  const [members,setMembers] = useState<string[] | null>([]);
  const {busy, error, send} = useSend();
  return <form className="new-project" onSubmit={event => {
    event.preventDefault();
    if (name.trim()) void send(async () => {
      const {id} = await organize({action:'project', name, ...(cloud && {team: cloud.version, members})});
      done();
      navigate(placePath({project:id!, tab:'today'}));
    });
  }}>
    <input aria-label="New project name" placeholder="Project name" value={name} maxLength={200}
      autoComplete="off" onChange={event => setName(event.target.value)}/>
    <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create'}</button>
    {cloud && <Access cloud={cloud} value={members} onChange={setMembers}/>}
    {error && <p role="alert">{error}</p>}
  </form>;
}

const editable = (project: Project) => /^l-[a-f0-9]{12}$/.test(project.id);

function accessLabel(project: Project, cloud?: Workspace) {
  if (project.members === undefined || !cloud) return;
  if (project.members === null) return 'Everyone in ' + cloud.name + ' can see it';
  const others = (cloud.members ?? []).filter(m => m.id !== cloud.memberId && project.members!.includes(m.id)).map(m => m.name);
  return others.length ? 'Shared with ' + others.join(', ') : 'Only you can see it';
}

function ChangeAccess({project,cloud}: {project: Project; cloud: Workspace}) {
  const current = project.members === null ? null : project.members!.filter(id => id !== cloud.memberId);
  const [open,setOpen] = useState(false);
  const [members,setMembers] = useState(current);
  const {busy, error, send} = useSend();
  if (!open) return <button className="edit-project image-action" onClick={() => { setMembers(current); setOpen(true); }}>Change access</button>;
  return <form className="edit-project" onSubmit={event => {
    event.preventDefault();
    void send(async () => { await organize({action:'access', project:project.id, team:cloud.version, members}); setOpen(false); });
  }}>
    <Access cloud={cloud} value={members} onChange={setMembers}/>
    <div className="actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

// A personal project goes to Oner Cloud for its owner only; this computer keeps its copy hidden.
function MoveProject({project,cloud}: {project: Project; cloud: Workspace}) {
  const [open,setOpen] = useState(false);
  const {busy, error, send} = useSend();
  if (!open) return <button className="edit-project image-action" onClick={() => setOpen(true)}>Move to {cloud.name}</button>;
  return <form className="edit-project" onSubmit={event => {
    event.preventDefault();
    void send(async () => {
      const {id} = await organize({action:'move', project:project.id, team:cloud.version});
      navigate(placePath({project:id!, tab:'today'}));
    });
  }}>
    <p>Only you will see it in {cloud.name}, and you can share it there later. Its records, comments and files move with it; labels,
      subtask links and original dates stay only in the copy on this computer, which stays as a backup.</p>
    <div className="actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Moving…' : 'Move'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

// The name and description of a project or a group, `fresh` for one that has only just been made. `was` is what the form opened with.
function EditAbout({kind, hint, save, fresh = false, ...now}: {kind: 'project' | 'group'; hint: string; name: string; description?: string; save: (name: string, description: string, was: {name: string; description?: string}) => Promise<unknown>; fresh?: boolean}) {
  const [was,setWas] = useState(fresh ? now : undefined);
  const [name,setName] = useState(now.name);
  const [description,setDescription] = useState(now.description ?? '');
  const {busy, error, send} = useSend();
  if (!was) return <button className="edit-project image-action" onClick={() => { setName(now.name); setDescription(now.description ?? ''); setWas(now); }}>Edit {kind}</button>;
  // A project's details close at a click beside them, so only a group's words are ever left open.
  return <form className="edit-project" data-dirty={kind === 'group' && (name !== was.name || description !== (was.description ?? '')) ? '' : undefined} onSubmit={event => {
    event.preventDefault();
    void send(async () => { await save(name, description, was); setWas(undefined); });
  }}>
    <input aria-label={cap(kind) + ' name'} value={name} maxLength={200} required autoFocus={fresh} onFocus={event => { if (fresh) event.target.select(); }} onChange={event => setName(event.target.value)}/>
    <textarea aria-label={cap(kind) + ' description'} placeholder={hint} value={description} maxLength={5000}
      onChange={event => setDescription(event.target.value)}/>
    <div className="actions"><button type="button" disabled={busy} onClick={() => setWas(undefined)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

const RuleText = ({rule}: {rule: Rule}) => <><span className="tag" data-required={rule.mandatory || undefined}>{rule.mandatory ? 'Required' : 'Advice'}</span>
  {' '}{rule.text}<small>{[rule.roles?.join(', ') || 'All roles', rule.when].filter(Boolean).join(' · ')}</small></>;
const byForce = <T extends {mandatory?: boolean}>(rules: T[]) => rules.toSorted((a,b) => Number(b.mandatory ?? false) - Number(a.mandatory ?? false));

function EditRule({rule, save, close}: {rule?: Rule; save: (rule: Rule | null) => Promise<unknown>; close: () => void}) {
  const [text,setText] = useState(rule?.text ?? '');
  const [mandatory,setMandatory] = useState(rule?.mandatory ?? false);
  const [was] = useState({text, mandatory});
  const {busy, error, send} = useSend();
  const put = (next: Rule | null) => void send(async () => { await save(next); close(); });
  return <form className="edit-project" data-dirty={text !== was.text || mandatory !== was.mandatory ? '' : undefined} onSubmit={event => { event.preventDefault(); put({...rule, text: text.trim(), mandatory}); }}>
    <textarea aria-label="Rule" placeholder="What agents do in every project here" value={text} maxLength={10000} autoFocus onChange={event => setText(event.target.value)}/>
    <label className="line"><input type="checkbox" checked={mandatory} onChange={event => setMandatory(event.target.checked)}/>Required</label>
    <div className="actions">{rule && <button type="button" className="remove-image" disabled={busy} onClick={() => put(null)}>Remove</button>}
      <button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function DeleteGroup({node, team, close}: {node: Node; team?: string; close: () => void}) {
  const {remove} = useShelf();
  const [open,setOpen] = useState(false);
  const {busy, error, send} = useSend();
  if (!open) return <button className="edit-project remove-image" onClick={() => setOpen(true)}>Delete group</button>;
  return <form className="edit-project" onSubmit={event => { event.preventDefault(); void send(async () => { await remove(node.id); close(); if (document.activeElement === document.body) seat(...node.list.map(p => p.id))?.focus(); }); }}>
    <p>{node.list.some(p => p.teamGroup && p.teamGroup !== node.id) ? 'Its projects go back to where the team keeps them.' : 'Its projects go back to the list.'}
      {node.group!.personal ? ' The logo and description of the group are deleted.' : ` The logo, description and rules of the group are deleted${team ? ' for everyone in ' + team : ''}.`}</p>
    <div className="actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

// A group's settings: what its projects share, and with them everyone and every agent working there. A group only one person
// sees says nothing to agents, or those of two people would work on one project by different rules.
export function GroupInfo({node, close}: {node: Node; close: () => void}) {
  const {workspace} = useProjects(), {edit, canMove} = useShelf();
  const group = node.group!, space = workspace(group.scope), team = space?.name, writable = canMove(group.scope) && (!group.scope || !!group.mine);
  const guests = node.list.filter(p => ruling(p) !== group.id).map(p => p.name);
  const [rule,setRule] = useState<string>();
  const rules = byForce(Object.entries(group.rules).map(([key,rule]) => ({key, ...rule})));
  const form = (key: string) => <EditRule key={key} rule={group.rules[key]} save={next => edit(group.id, {rules: {[key]: next}})} close={() => setRule(undefined)}/>;
  return <div className="info">
    <h2><Cover node={node}/>{group.name}</h2>
    <small>{!team ? 'Only on this device' : group.personal ? 'Only you see it' + (space!.owner === space!.memberId ? ' until you set your order for the team' : '') :
      'Shared with everyone in ' + team + ' who sees a project in it' + (writable ? '' : `. Only ${space!.members?.find(m => m.id === space!.owner)?.name ?? 'its owner'} can change it`)}</small>
    {writable && <ImageButton group={group} action="logo" current={group.logo} name={group.name}/>}
    {group.description && <p>{group.description}</p>}
    {writable && <EditAbout kind="group" hint="What these projects are for" name={group.name} description={group.description} fresh={group.name === 'New group'}
      save={(name, description, was) => edit(group.id, {...(name.trim() !== was.name && {name: name.trim()}), ...(description !== was.description && {description})})}/>}
    {!group.personal && (writable || !!rules.length) && <h3>Rules for agents in every project here</h3>}
    {rules.map(({key, ...said}) => rule === key ? form(key) : writable ? <button key={key} className="rule" onClick={() => setRule(key)}><span><RuleText rule={said}/></span></button> :
      <div key={key} className="rule"><RuleText rule={said}/></div>)}
    {!group.personal && !!(rules.length || group.description) && !!guests.length && <small>Not for {guests.join(', ')}: only you keep {guests.length === 1 ? 'it' : 'them'} here.</small>}
    {writable && !group.personal && (rule !== undefined && !Object.hasOwn(group.rules, rule) ? form(rule) : <button className="image-action" onClick={() => setRule('r-' + crypto.randomUUID().slice(0, 8))}>Add a rule</button>)}
    {writable && <DeleteGroup node={node} team={team} close={close}/>}
  </div>;
}

type Guidance = {
  rules: Rule[];
  tasks: {goal: string; repo: string; status: string; next?: string}[];
  repos: {repo: string; role: string}[];
};

// What agents follow and work on in a team project, kept in Oner Cloud beside it.
function ForAgents({project}: {project: Project}) {
  const [data,setData] = useState<Guidance | null>();
  useEffect(() => {
    request<Guidance>('workspace?' + new URLSearchParams({project: project.id.split(':').at(-1)!})).then(setData, () => setData(null));
  },[project.id]);
  if (data === null) return <><h3>Rules for agents</h3><small role="alert">Could not read them. Refresh to try again.</small></>;
  if (!data) return null;
  const rules = byForce(data.rules);
  // A repository the cloud cannot turn into a link, such as an SSH address, is missing from Links.
  const repos = data.repos.filter(r => !project.links?.some(link => link.title === r.repo));
  return <>
    {!!repos.length && !project.links?.length && <h3>Links and repositories</h3>}
    {repos.map(r => <div key={r.repo}><code>{r.repo}</code>{r.role && <small>{r.role}</small>}</div>)}
    {!!rules.length && <h3>Rules for agents</h3>}
    {rules.map((r,i) => <div className="rule" key={i}><RuleText rule={r}/></div>)}
    {!!data.tasks.length && <h3>Agent tasks in progress</h3>}
    {data.tasks.map((t,i) => <div key={i}>{t.goal}<small>{[t.status, t.repo, t.next].filter(Boolean).join(' · ')}</small></div>)}
  </>;
}

export function ProjectInfo({project}: {project:Project}) {
  const {projects,groups,workspace,workspaceLabel} = useProjects();
  const cloud = useCloud();
  const team = project.scope ? workspace(project.scope) : undefined;
  const access = accessLabel(project, team);
  const group = groups?.find(g => g.id === ruling(project)), shared = Object.entries(group?.rules ?? {});
  const related = projects.filter(p => p.scope === project.scope && (project.related?.includes(p.id) || p.related?.includes(project.id)));
  return <div className="info">
    <h2><Mark id={project.id}/>{project.name}</h2>
    <small>{!project.scope ? 'Edits and new records stay on this device.' :
      project.shared && !team?.readOnly ? access ?? 'Shared with ' + (workspaceLabel(project.scope) ?? 'your team') : 'Read only'}</small>
    <ImageButton key={project.id} project={project} action="logo" current={project.logo} name={project.name}/>
    {project.description && <p>{project.description}</p>}
    {editable(project) && <EditAbout key={project.id} kind="project" hint="What this project is for" name={project.name} description={project.description}
      save={(name, description) => organize({action:'project', id:project.id, name, description, before:{name:project.name, description:project.description ?? ''}})}/>}
    {access && team && !team.readOnly && <ChangeAccess key={project.id} project={project} cloud={team}/>}
    {cloud && (editable(project) || project.id === 'personal') && <MoveProject key={project.id} project={project} cloud={cloud}/>}
    {!!project.links?.length && <h3>Links and repositories</h3>}
    {project.links?.map(link => <div key={link.url}><External url={link.url} title={link.title}/>{link.role && <small>{link.role}</small>}</div>)}
    {team?.members && <ForAgents key={'agents:' + project.id} project={project}/>}
    {group && (group.description || !!shared.length) && <><h3>From the group {group.name}</h3>{group.description && <p>{group.description}</p>}
      {byForce(shared.map(([key,rule]) => ({key, ...rule}))).map(({key, ...rule}) => <div className="rule" key={key}><RuleText rule={rule}/></div>)}</>}
    {!!related.length && <h3>Connected projects</h3>}
    {related.map(p => <ProjectRow key={p.id} project={p}/>)}
  </div>;
}

