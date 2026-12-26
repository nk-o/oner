// A project's details: who sees it, what it is for, its links, and the rules its agents follow.
import { useState } from 'react';
import { Picker, useOneForm, useSend } from './controls';
import { LogoButton } from './images';
import { cap, others, place, placePath, useProjects, type Project, type Rule, type Workspace } from './model';
import { ruling } from '../project-model.mjs';
import { Mark } from './rows';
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

function accessLabel(project: Project, cloud?: Workspace) {
  if (project.members === undefined || !cloud) return;
  if (project.members === null) return 'Everyone in ' + cloud.name + ' can see it';
  const names = others(project, cloud)?.map(m => m.name);
  return names?.length ? 'Shared with ' + names.join(', ') : 'Only you can see it';
}

function ChangeAccess({project,cloud}: {project: Project; cloud: Workspace}) {
  const current = project.members === null ? null : project.members!.filter(id => id !== cloud.memberId);
  const [open,setOpen] = useState(false);
  const [members,setMembers] = useState(current);
  const {busy, error, send} = useSend();
  if (!open) return <button className="edit-project image-action" onClick={() => { setMembers(current); setOpen(true); }}>Change access</button>;
  return <form className="edit-project" data-dirty={String(members && members.toSorted()) !== String(current && current.toSorted()) ? '' : undefined} onSubmit={event => {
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
      links to other projects, subtask links and original dates stay only in the copy on this computer, which stays as a backup.</p>
    <div className="actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Moving…' : 'Move'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

// The name and description of a project or a group. With `fresh` the form is open at once, on that field. `was` is what the form opened with.
function EditAbout({kind, hint, save, fresh, ...now}: {kind: 'project' | 'group'; hint: string; name: string; description?: string; save: (name: string, description: string, was: {name: string; description?: string}) => Promise<unknown>; fresh?: 'name' | 'description'}) {
  const [was,setWas] = useState(fresh ? now : undefined);
  const [name,setName] = useState(now.name);
  const [description,setDescription] = useState(now.description ?? '');
  const {busy, error, send} = useSend();
  if (!was) return <button className="edit-project image-action" onClick={() => { setName(now.name); setDescription(now.description ?? ''); setWas(now); }}>Edit {kind}</button>;
  return <form className="edit-project" data-dirty={name !== was.name || description !== (was.description ?? '') ? '' : undefined} onSubmit={event => {
    event.preventDefault();
    void send(async () => { await save(name, description, was); setWas(undefined); });
  }}>
    <input aria-label={cap(kind) + ' name'} value={name} maxLength={200} required autoFocus={fresh === 'name'} onFocus={event => { if (fresh === 'name') event.target.select(); }} onChange={event => setName(event.target.value)}/>
    <textarea aria-label={cap(kind) + ' description'} placeholder={hint} value={description} maxLength={5000} autoFocus={fresh === 'description'}
      onChange={event => setDescription(event.target.value)}/>
    <div className="actions"><button type="button" disabled={busy} onClick={() => setWas(undefined)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

const RuleText = ({rule}: {rule: Rule}) => <>{rule.text}<small>{[!rule.mandatory && 'Advice', rule.roles?.join(', '), rule.when].filter(Boolean).join(' · ')}</small></>;

/** Rules for agents, the required ones first. With `save` each can be changed, and one added. */
export function Rules({rules, hint = '', save}: {rules: Record<string, Rule>; hint?: string; save?: (rules: Record<string, Rule | null>) => Promise<unknown>}) {
  const {editing, edit, adder} = useOneForm(), {stays} = useShelf();
  // One rule is written at a time, so another does not take the place of words that are not saved.
  const start = (key: string) => { if (editing === undefined || !stays()) edit(key); };
  const form = (key: string) => <EditRule key={key} rule={rules[key]} hint={hint} save={next => save!({[key]: next})} close={() => edit(undefined)}/>;
  return <>{Object.entries(rules).sort(([, a], [, b]) => Number(b.mandatory ?? false) - Number(a.mandatory ?? false)).map(([key, rule]) => save && editing === key ? form(key) :
      save ? <button key={key} type="button" className="rule" onClick={() => start(key)}><span><RuleText rule={rule}/></span></button> : <div key={key} className="rule"><RuleText rule={rule}/></div>)}
    {save && (editing !== undefined && !Object.hasOwn(rules, editing) ? form(editing) : <button ref={adder} type="button" className="o-none" onClick={() => start('r-' + crypto.randomUUID().slice(0, 8))}>Add a rule</button>)}</>;
}

function EditRule({rule, hint, save, close}: {rule?: Rule; hint: string; save: (rule: Rule | null) => Promise<unknown>; close: () => void}) {
  const [text,setText] = useState(rule?.text ?? '');
  const [mandatory,setMandatory] = useState(rule?.mandatory ?? false);
  const [when,setWhen] = useState(rule?.when ?? '');
  const [was] = useState({text, mandatory, when});
  const {busy, error, send} = useSend();
  const put = (next: Rule | null) => void send(async () => { await save(next); close(); });
  return <form className="edit-project" data-dirty={text !== was.text || mandatory !== was.mandatory || when !== was.when ? '' : undefined} onSubmit={event => { event.preventDefault(); put({...rule, text: text.trim(), mandatory, when: when.trim() || undefined}); }}>
    <textarea aria-label="Rule" placeholder={hint} value={text} maxLength={10000} autoFocus onChange={event => setText(event.target.value)}/>
    <input aria-label="When it applies" placeholder="When it applies, optional" value={when} maxLength={1000} onChange={event => setWhen(event.target.value)}/>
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
  return <form className="edit-project" onSubmit={event => { event.preventDefault(); void send(async () => { await remove(node.id); close(); if (place.group === node.id) navigate('/'); if (document.activeElement === document.body) seat(...node.list.map(p => p.id))?.focus(); }); }}>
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
  const {workspace} = useProjects(), {edit, canMove, telling} = useShelf();
  const group = node.group!, space = workspace(group.scope), team = space?.name, writable = canMove(group.scope) && (!group.scope || !!group.mine);
  const guests = node.list.filter(p => ruling(p) !== group.id).map(p => p.name);
  const ruled = Object.keys(group.rules).length;
  return <div className="info">
    <h2><Cover node={node}/>{group.name}</h2>
    <small>{!team ? 'Only on this device' : group.personal ? 'Only you see it' + (space!.owner === space!.memberId ? ' until you set your order for the team, and then it can have rules' : '') :
      'Shared with everyone in ' + team + ' who sees a project in it' + (writable ? '' : `. Only ${space!.members?.find(m => m.id === space!.owner)?.name ?? 'its owner'} can change it`)}</small>
    {writable && <LogoButton group={group} current={group.logo} name={group.name}/>}
    {group.description && <p>{group.description}</p>}
    {writable && <EditAbout kind="group" hint="What these projects are for" name={group.name} description={group.description} fresh={group.name === 'New group' ? 'name' : telling ? 'description' : undefined}
      save={(name, description, was) => edit(group.id, {...(name.trim() !== was.name && {name: name.trim()}), ...(description !== was.description && {description})})}/>}
    {!group.personal && (writable || !!ruled) && <><h3>Rules for agents in every project here</h3>
      <Rules rules={group.rules} hint="What agents do in every project here" save={writable ? rules => edit(group.id, {rules}) : undefined}/></>}
    {!group.personal && !!(ruled || group.description) && !!guests.length && <small>Not for {guests.join(', ')}: only you keep {guests.length === 1 ? 'it' : 'them'} here.</small>}
    {writable && <DeleteGroup node={node} team={team} close={close}/>}
  </div>;
}

// What the person manages of a project rather than reads: its name and purpose, logo, who sees it and where it is kept.
// With `done` it opens on the words about the project and ends once they are saved.
export function ProjectInfo({project, writable, done}: {project: Project; writable: boolean; done?: () => void}) {
  const {workspace, workspaceLabel} = useProjects(), {amend} = useShelf(), cloud = useCloud();
  const team = project.scope ? workspace(project.scope) : undefined, access = accessLabel(project, team);
  return <div className="info">
    <h2><Mark id={project.id}/>{project.name}</h2>
    <small>{!project.scope ? 'Edits and new records stay on this device.' :
      project.shared && !team?.readOnly ? access ?? 'Shared with ' + (workspaceLabel(project.scope) ?? 'your team') : 'Read only'}</small>
    <LogoButton project={project} current={project.logo} name={project.name}/>
    {project.description && <p>{project.description}</p>}
    {writable && <EditAbout kind="project" hint="What this project is for" name={project.name} description={project.description} fresh={done && 'description'}
      save={(name, description, was) => amend(project, {...(name.trim() !== was.name && {name: name.trim()}), ...(description !== (was.description ?? '') && {description})}, {name: was.name, description: was.description ?? ''}).then(done)}/>}
    {access && team && !team.readOnly && <ChangeAccess project={project} cloud={team}/>}
    {cloud && !project.scope && (writable || project.id === 'personal') && <MoveProject project={project} cloud={cloud}/>}
  </div>;
}
