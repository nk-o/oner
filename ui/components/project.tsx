// A project's details: who sees it, what it is for, its links, and the rules its agents follow.
import { useEffect, useState } from 'react';
import { Picker } from './controls';
import { ImageButton } from './images';
import { path, useProjects, type Project, type Workspace } from './model';
import { External, Mark, ProjectRow } from './rows';
import { request } from './settings-api';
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
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  return <form className="new-project" onSubmit={async event => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const {id} = await organize({action:'project', name, ...(cloud && {team: cloud.version, members})});
      done();
      navigate(path({project:id!}));
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }}>
    <input aria-label="New project name" placeholder={cloud ? 'New project' : 'New project on this computer'} value={name} maxLength={200}
      autoComplete="off" onChange={event => setName(event.target.value)}/>
    <button type="submit" className="primary" disabled={busy || !name.trim()}>Create</button>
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
  const [error,setError] = useState('');
  if (!open) return <button className="edit-project image-action" onClick={() => { setMembers(current); setOpen(true); }}>Change access</button>;
  return <form className="edit-project" onSubmit={async event => {
    event.preventDefault();
    setError('');
    try {
      await organize({action:'access', project:project.id, team:cloud.version, members});
      setOpen(false);
    } catch (err) { setError((err as Error).message); }
  }}>
    <Access cloud={cloud} value={members} onChange={setMembers}/>
    <div className="actions"><button type="button" onClick={() => setOpen(false)}>Cancel</button>
      <button type="submit" className="primary">Save</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

// A personal project goes to Oner Cloud for its owner only; this computer keeps its copy hidden.
function MoveProject({project,cloud}: {project: Project; cloud: Workspace}) {
  const [open,setOpen] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  if (!open) return <button className="edit-project image-action" onClick={() => setOpen(true)}>Move to {cloud.name}</button>;
  return <form className="edit-project" onSubmit={async event => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const {id} = await organize({action:'move', project:project.id, team:cloud.version});
      navigate(path({project:id!}));
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }}>
    <p>Only you will see it in {cloud.name}, and you can share it there later. Its records, comments and files move with it; labels,
      subtask links and original dates stay only in the copy on this computer, which stays as a backup.</p>
    <div className="actions"><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Moving…' : 'Move'}</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function EditProject({project}: {project: Project}) {
  const [open,setOpen] = useState(false);
  const [name,setName] = useState(project.name);
  const [description,setDescription] = useState(project.description ?? '');
  const [error,setError] = useState('');
  if (!open) return <button className="edit-project image-action" onClick={() => { setName(project.name); setDescription(project.description ?? ''); setOpen(true); }}>Edit project</button>;
  return <form className="edit-project" onSubmit={async event => {
    event.preventDefault();
    setError('');
    try {
      await organize({action:'project', id:project.id, name, description, before:{name:project.name, description:project.description ?? ''}});
      setOpen(false);
    } catch (err) { setError((err as Error).message); }
  }}>
    <input aria-label="Project name" value={name} maxLength={200} required onChange={event => setName(event.target.value)}/>
    <textarea aria-label="Project description" placeholder="What this project is for" value={description}
      onChange={event => setDescription(event.target.value)}/>
    <div className="actions"><button type="button" onClick={() => setOpen(false)}>Cancel</button>
      <button type="submit" className="primary" disabled={!name.trim()}>Save</button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

type Guidance = {
  rules: {mandatory: boolean; roles?: string[]; text: string; when?: string}[];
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
  const rules = data.rules.toSorted((a,b) => Number(b.mandatory) - Number(a.mandatory));
  // A repository the cloud cannot turn into a link, such as an SSH address, is missing from Links.
  const repos = data.repos.filter(r => !project.links?.some(link => link.title === r.repo));
  return <>
    {!!repos.length && !project.links?.length && <h3>Links and repositories</h3>}
    {repos.map(r => <div key={r.repo}><code>{r.repo}</code>{r.role && <small>{r.role}</small>}</div>)}
    {!!rules.length && <h3>Rules for agents</h3>}
    {rules.map((r,i) => <div className="rule" key={i}><span className="tag" data-required={r.mandatory || undefined}>{r.mandatory ? 'Required' : 'Advice'}</span>
      {' '}{r.text}<small>{[r.roles?.join(', ') || 'All roles', r.when].filter(Boolean).join(' · ')}</small></div>)}
    {!!data.tasks.length && <h3>Agent tasks in progress</h3>}
    {data.tasks.map((t,i) => <div key={i}>{t.goal}<small>{[t.status, t.repo, t.next].filter(Boolean).join(' · ')}</small></div>)}
  </>;
}

export function ProjectInfo({project}: {project:Project}) {
  const {projects,workspace,workspaceLabel} = useProjects();
  const cloud = useCloud();
  const team = project.scope ? workspace(project.scope) : undefined;
  const access = accessLabel(project, team);
  const related = projects.filter(p => p.scope === project.scope && (project.related?.includes(p.id) || p.related?.includes(project.id)));
  return <div className="info">
    <h2><Mark id={project.id}/>{project.name}</h2>
    <small>{!project.scope ? 'Edits and new records stay on this device.' :
      project.shared && !team?.readOnly ? access ?? 'Shared with ' + (workspaceLabel(project.scope) ?? 'your team') : 'Read only'}</small>
    <ImageButton key={project.id} project={project} action="logo" current={project.logo} name={project.name}/>
    {project.description && <p>{project.description}</p>}
    {editable(project) && <EditProject key={project.id} project={project}/>}
    {access && team && !team.readOnly && <ChangeAccess key={project.id} project={project} cloud={team}/>}
    {cloud && (editable(project) || project.id === 'personal') && <MoveProject key={project.id} project={project} cloud={cloud}/>}
    {!!project.links?.length && <h3>Links and repositories</h3>}
    {project.links?.map(link => <div key={link.url}><External url={link.url} title={link.title}/>{link.role && <small>{link.role}</small>}</div>)}
    {team?.members && <ForAgents key={'agents:' + project.id} project={project}/>}
    {!!related.length && <h3>Connected projects</h3>}
    {related.map(p => <ProjectRow key={p.id} project={p}/>)}
  </div>;
}

