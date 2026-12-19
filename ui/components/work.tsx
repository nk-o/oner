import { ChevronDown, ChevronRight } from 'lucide-react';
import { Status } from './status';
import { useEffect, useState } from 'react';
import { priorityRank } from '../project-model.mjs';
import { archived, completed, current, choices, clean, params, participants, path, personPath, projectSearchText, recordPath,
  resource, useProjects, when, agents, type Project, type RecordItem, type Workspace } from './model';
import { ImageButton } from './images';
import { navigate, organize } from './store';
import { Picker } from './controls';
import { request } from './settings-api';
import { External, Initial, ItemRow, List, Mark, ProjectRow } from './rows';

function Stack({id,items}: {id:string; items: RecordItem[]}) {
  const {projectFor, projectSuffix} = useProjects();
  const [expanded,setExpanded] = useState(false);
  const project = projectFor(id);
  const suffix = project && projectSuffix(project);
  return <section>
    <h2><a href={path({project:id})}>{project?.logo?.src && <Mark id={id}/>}{project?.name ?? 'Unavailable project'}
      {suffix && <small>{suffix}</small>}<ChevronRight size={13}/></a>
      {items.length > 2 && <button className="more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Less' : '+' + (items.length - 2)}<ChevronDown size={14}/>
      </button>}
    </h2>
    <List items={expanded ? items : items.slice(0,2)} compact/>
  </section>;
}

// These wait on a person and come first, the last one on top.
const waiting = ['In review','Needs decision'];
// Then by priority; the sort is stable, so equal ones keep the newest first.
const prioritize = (a: RecordItem,b: RecordItem) => waiting.indexOf(b.status) - waiting.indexOf(a.status) || priorityRank(a) - priorityRank(b);

export function Home() {
  const {items,fold} = useProjects();
  const [all,setAll] = useState(false);
  const work = fold(items.filter(item => item.bucket === 'work' && current(item))).sort(prioritize);
  const groups = [...Map.groupBy(work,item => item.project)];
  return <main className="home"><div className="stream">
    {groups.slice(0,all ? undefined : 3).map(([id,items]) => <Stack key={id} id={id} items={items}/>)}
    {groups.length > 3 && <button className="more" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? 'Show fewer projects' : 'Show ' + (groups.length - 3) + ' more projects'}
    </button>}
    {!groups.length && <><h1>All caught up</h1><a href={path({view:'projects'})}>Browse projects<ChevronRight size={14}/></a></>}
  </div></main>;
}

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

function NewProject() {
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

function DirectoryRow({project}: {project: Project}) {
  const {workspace} = useProjects();
  const access = accessLabel(project, workspace(project.scope));
  return <a className="row" href={path({project: project.id})}><Mark id={project.id}/>
    <span className="name"><span>{project.name}</span>{project.description && <small>{project.description}</small>}
      {access && <small className="narrow">{access}</small>}</span>
    {access && <small>{access}</small>}
  </a>;
}

// One page for every project: each Oner Cloud workspace, then the projects on this computer.
export function Directory() {
  const {projects,projectFor,workspaces,cloud: session} = useProjects();
  const cloud = useCloud();
  const [query,setQuery] = useState('');
  const matches = projects.filter(p => projectSearchText(p).toLowerCase().includes(query.trim().toLowerCase()));
  const groups = Map.groupBy(matches, p => p.scope ?? '');
  const local = projectFor('personal');
  return <main className="directory"><h1>Projects</h1>
    <input type="search" aria-label="Find a project" placeholder="Find a project…" value={query} onChange={event => setQuery(event.target.value)}/>
    {[...new Set([...Object.keys(workspaces), ...groups.keys()])].filter(Boolean).map(scope => (groups.has(scope) || !query) && <section key={scope}>
      <h2>{workspaces[scope]?.name ?? 'Oner Cloud'}{workspaces[scope]?.writer && <small>Signed in as {workspaces[scope].writer}</small>}</h2>
      {groups.get(scope)?.map(p => <DirectoryRow key={p.id} project={p}/>) ?? <small>No team projects yet.</small>}
    </section>)}
    {local && session !== 'signed_in' && !query && <section>
      <h2>Team projects</h2>
      <div className="sign-in">
        <p><b>{session === 'expired' ? 'Your Oner Cloud session expired' : 'Team projects live in Oner Cloud'}</b>
          Sign in to see and share them. Projects on this computer keep working without it.</p>
        <a className="primary" href="/?view=settings&section=cloud">{session === 'expired' ? 'Sign in again' : 'Sign in'}</a>
      </div>
    </section>}
    {groups.has('') && <section>
      <h2>On this computer<small>No account needed</small></h2>
      {groups.get('')!.map(p => <DirectoryRow key={p.id} project={p}/>)}
    </section>}
    {!matches.length && <small>No matching projects.</small>}
    {(local || cloud) && <NewProject/>}
  </main>;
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

function ArchiveLink({records,href}: {records: RecordItem[]; href: string}) {
  const count = records.filter(archived).length;
  const open = params.get('bucket') === 'archive';
  return (count > 0 || open) && <a className="archive" href={href} aria-current={open ? 'page' : undefined}>
    Archive<small>{count}</small>{!open && <ChevronRight size={14}/>}
  </a>;
}

function Team({scope,project,heading}: {scope?: string; project?: Project; heading:boolean}) {
  const {items,projects,projectFor,projectLabel,roster,workspaceLabel,fold} = useProjects();
  const [filters,setFilters] = useState<Record<string,string>>({});
  const records = items.filter(i => current(i) && i.scope === scope && (!project || i.project === project.id));
  const names = roster(scope);
  const filed = new Set(records.map(i => i.project));
  const available = projects.filter(p => filed.has(p.id));
  const statuses = records.map(item => item.status);
  const filtered = fold(records.filter(i => Object.entries(filters).every(([key,value]) => !value ||
    i[key as keyof RecordItem] === value)));
  const groups = Map.groupBy(filtered,i => i.assignee && names.includes(i.assignee) ? i.assignee : '');
  function filter(key:string,label:string,options:Record<string,string>) {
    return <Picker label={label} options={options} value={filters[key] ?? ''} searchable
      searchText={key === 'project' ? id => { const p = projectFor(id); return p && projectSearchText(p); } : undefined}
      onChange={value => setFilters({...filters,[key]:value})} icon={key === 'executor' ? undefined :
        value => value && (key === 'project' ? <Mark id={value}/> : key === 'status' ? <Status value={value}/> : <Initial name={value} scope={scope}/>)}/>;
  }
  return <section className="team">
    {heading && <h2>{scope ? workspaceLabel(scope) ?? 'Team' : 'Personal'}</h2>}
    {!names.length && <p><small>{scope ? 'No people in this workspace.' : 'Add a local roster to assign personal work.'}</small></p>}
    <div className="filters">
      {filter('assignee','Assignee',{'':'Everyone',...Object.fromEntries(names.map(name => [name,name]))})}
      {filter('executor','Executor',{'':'All executors',...choices(records.flatMap(i => i.executor || []))})}
      {filter('status','Status',{'':'All statuses',...Object.fromEntries(statuses.map(label => [label,label]))})}
      {!project && filter('project','Project',{'':'All projects',...Object.fromEntries(available.map(p => [p.id,projectLabel(p, available)]))})}
    </div>
    {[...names,''].map(name => {
      const group = groups.get(name);
      if ((!name && !group) || (filters.assignee && filters.assignee !== name)) return null;
      return <div key={name}>
        <h2>{name ? <a href={personPath(name,scope)}><Initial name={name} scope={scope}/>{name}</a> : 'Unassigned'}<small>{group?.length ?? 0}</small></h2>
        {group ? <List items={group} context={!project}/> : <small>No assignments here.</small>}
      </div>;
    })}
    {!names.length && !filtered.length && <small>No work matches these filters.</small>}
  </section>;
}

export function People() {
  const {workspaces,activeScope,items,roster,personSuffix,fold} = useProjects();
  const name = params.get('person');
  if (name) {
    if (!roster(activeScope).includes(name)) return <main><h1>Person unavailable</h1></main>;
    const bucket = params.get('bucket');
    const shown = bucket === 'archive' ? archived : bucket === 'completed' ? completed : (i: RecordItem) => !completed(i) && !archived(i);
    const finished = bucket === 'archive' || bucket === 'completed';
    const records = items.filter(i => i.scope === activeScope && participants(i).includes(name));
    const visible = finished ? records.filter(shown) : fold(records.filter(shown));
    const page = (bucket: string) => personPath(name,activeScope) + '&bucket=' + bucket;
    const suffix = personSuffix(name, activeScope);
    return <main>
      <h1><Initial name={name} scope={activeScope}/>{name}{suffix && <small>{suffix}</small>}</h1>
      <nav className="buckets">{['Work','Completed'].map(label =>
        <a key={label} href={label === 'Completed' ? page('completed') : personPath(name,activeScope)}
          aria-current={finished === (label === 'Completed') ? 'page' : undefined}>{label}</a>)}</nav>
      {finished && <ArchiveLink records={records} href={page('archive')}/>}
      {visible.length ? <List items={visible} context/> : <small>No work or discussions here.</small>}
    </main>;
  }
  const scopes = Object.keys(workspaces);
  return <main><h1>People</h1><Team heading={!!scopes.length}/>
    {scopes.map(scope => <Team scope={scope} key={scope} heading/>)}
  </main>;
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

const tabs = {work:'Work',people:'People',library:'Library',plans:'Plans',activity:'Activity',review:'To sort',completed:'Completed'};
const empty: Record<string,string> = {work:'No work yet. Add a task below.', plans:'Choose a plan in a task’s details to group work here.',
  review:'Everything has been sorted.',library:'Add a document below to start the library.',archive:'No archived records.',completed:'Nothing finished recently.'};

function Activity({records,project}: {records: RecordItem[]; project: Project}) {
  const activity = records.flatMap(item => [{item,date:item.updatedAt || item.createdAt,comment:undefined},
    ...item.comments.map(comment => ({item,date:comment.createdAt,comment}))])
    .sort((a,b) => (Date.parse(b.date ?? '') || 0) - (Date.parse(a.date ?? '') || 0));
  return <>
    <h2>Recently updated</h2>
    {!activity.length && <small>Changes to local records will appear here.</small>}
    {activity.map(({item,date,comment},index) => !comment ? <ItemRow key={recordPath(item)} item={item} activity/> :
      <a key={index} className="row" href={recordPath(item) + '#discussion'}><Initial name={comment.author} scope={item.scope}/>
        <span className="name"><small>{comment.author} · {item.title}</small><span>{clean(comment.body).slice(0,180)}</span></span>
        <small>{when(date)}</small>
      </a>)}
    {agents && !!project.tasks?.length && <><h2>Workspace activity</h2>
      {project.tasks.map((t,i) => <p className="line" key={i}>{t.title}<small>{t.status}</small></p>)}</>}
  </>;
}

export function ProjectPage({project}: {project: Project}) {
  const {items, projects, projectSuffix, fold} = useProjects();
  const records = items.filter(item => item.project === project.id);
  const active = records.filter(current);
  const bucket = params.get('bucket') || 'work';
  const finished = ['completed','archive'].includes(bucket);
  const page = (bucket:string,extra = {}) => path({project:project.id,bucket,...extra});
  const personal = !!project.scope && active.some(i => !i.scope);
  const plan = params.get('plan');
  const listed = records.filter(i => {
    if (bucket === 'archive') return archived(i);
    if (bucket === 'completed') return completed(i);
    if (bucket === 'library') return !archived(i) && (i.bucket === 'library' && current(i) || resource(i));
    if (bucket === 'plans') return current(i) && i.plan && (!plan || plan === i.plan);
    return i.bucket === bucket && current(i);
  });
  const visible = (finished ? listed : fold(listed)).sort(prioritize);
  const groups = Map.groupBy(visible,i => {
    if (bucket === 'work' && waiting.includes(i.status)) return i.status;
    if (bucket === 'plans') return i.plan!;
    return (bucket !== 'work' && i.groupTitle) || i.plan || i.groupTitle || i.area || 'Other';
  });
  return <main>
    <h1 className="project-title"><Mark id={project.id}/><span>{project.name}</span><small>{projectSuffix(project)}</small></h1>
    <nav className="buckets" aria-label="Project views">
      {Object.entries(tabs).map(([key,name]) => <a key={key} href={page(key)} aria-current={key === (finished ? 'completed' : bucket) ? 'page' : undefined}>
        {name}{key === 'review' && <small>{fold(active.filter(i => i.bucket === key)).length}</small>}
      </a>)}
    </nav>
    {finished && <ArchiveLink records={records} href={page('archive')}/>}
    {bucket === 'people' ? <><Team scope={project.scope} project={project} heading={personal}/>
      {personal && <Team project={project} heading/>}</> :
      bucket === 'activity' ? <Activity records={active} project={project}/> :
      !visible.length ? <small>{empty[bucket] ?? 'No records.'}</small> :
      [...groups].map(([name,group]) => <section className="group" key={name}>
        <h2>{group.every(i => i.plan === name) && !plan && !finished && group.every(current)
          ? <a href={page('plans',{plan:name})}>{name}<ChevronRight size={14}/></a> : name}<small>{group.length}</small></h2>
        <List items={group}/>
      </section>)}
  </main>;
}
