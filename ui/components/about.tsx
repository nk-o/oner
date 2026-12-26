// What a project or a group is, behind its name in the top bar: what it is for, what it stands on, and what agents follow there.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, Ellipsis, Pencil, Plus } from 'lucide-react';
import { single, Tip, useOneForm, useSend } from './controls';
import { useDesk } from './desk';
import { placePath, useProjects, type Group, type Project, type Rule } from './model';
import { ProjectInfo, Rules } from './project';
import { repositoryName, ruling } from '../project-model.mjs';
import { External, Mark } from './rows';
import { request } from './settings-api';
import { toolsOf, useShelf } from './shelf';

/** Whether this person may change what the project says. */
export function useWritable(project: Project) {
  const {canMove} = useShelf();
  return project.scope ? !!project.shared && !project.readOnly && canMove(project.scope) : /^l-[a-f0-9]{12}$/.test(project.id);
}

function Row({to, note, children}: {to: Project; note?: string; children?: ReactNode}) {
  // Words that do not fit are read whole in the tooltip, which has to be on before the pointer comes.
  const [cut, setCut] = useState(false), row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const link = row.current!.querySelector('a')!, measure = () => setCut([...link.children].some(e => e.scrollWidth > e.clientWidth)), size = new ResizeObserver(measure);
    measure();
    size.observe(link);
    return () => size.disconnect();
  }, [to.name, note]);
  return <div className="o-link" ref={row}><Tip disabled={!cut} label={[to.name, note].filter(Boolean).join(' · ')}>
    <a href={placePath({project: to.id, tab: 'today'})}><Mark id={to.id}/><span>{to.name}</span>{note && <small>{note}</small>}</a></Tip>{children}</div>;
}

function Fold({title, count, children}: {title: string; count?: number; children: ReactNode}) {
  const [open, set] = useState(false), {stays} = useShelf();
  return <section className="o-told"><button type="button" aria-expanded={open} aria-label={count ? `${title}, ${count}` : title} onClick={event => { if (!event.currentTarget.parentElement!.querySelector('[data-dirty]') || !stays()) set(!open); }}><span>{title}</span>{!!count && <small>{count}</small>}<ChevronRight size={15}/></button>{open && <div>{children}</div>}</section>;
}

/** The projects it uses, each with a few words on what for. A link is kept once, by the project that uses the other. */
function Uses({project, quiet}: {project: Project; quiet: boolean}) {
  const {projects} = useProjects(), {show} = useDesk(), {amend, stays} = useShelf(), writable = useWritable(project);
  const [query, find] = useState<string>(), [editing, edit] = useState<string>(), adder = useRef<HTMLButtonElement>(null);
  const uses = (project.related ?? []).flatMap(id => projects.find(p => p.id === id) ?? []), said = (to: Project) => project.usesFor?.[to.id] ?? '';
  const words = query?.trim().toLowerCase() ?? '', free = projects.filter(p => p.scope === project.scope && p.id !== project.id && !project.related?.includes(p.id) && p.name.toLowerCase().includes(words)).slice(0, 6);
  const save = (to: Project, note: string | null) => amend(project, {uses: {[to.id]: note}});
  const failed = (error: unknown) => show({text: (error as Error).message, alert: true});
  const undoable = (sent: Promise<unknown>, text: string, undo: () => Promise<unknown>) => void sent.then(() => show({text, undo: () => { show(null); undo().catch(failed); }}), failed);
  const stop = () => { find(undefined); adder.current?.focus(); };
  function add(to: Project) { if (editing && stays()) return; stop(); edit(to.id); undoable(save(to, ''), 'Linked to ' + to.name, () => save(to, null)); }
  function drop(to: Project) { const note = said(to); edit(undefined); adder.current?.focus(); undoable(save(to, null), 'No longer linked to ' + to.name, () => save(to, note)); }
  if (!uses.length && !writable) return null;
  return <section><h3>Uses{writable && <button ref={adder} type="button" className="o-act" aria-label="Add a project it uses" aria-expanded={query !== undefined} onClick={() => find(query === undefined ? '' : undefined)}><Plus size={17}/></button>}</h3>
    {query !== undefined && <div className="o-find"><input type="search" autoFocus aria-label="Find a project" placeholder="Which project does it use?" value={query} onChange={event => find(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && free[0]) { event.preventDefault(); add(free[0]); } if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); stop(); } }}/>
      {free.map(p => <button key={p.id} type="button" onClick={() => add(p)}><Mark id={p.id}/><span>{p.name}</span></button>)}{!free.length && <small>{words ? 'No other project with this name' : 'No other project to link'}</small>}</div>}
    {uses.map(p => writable && editing === p.id ? <Note key={p.id} to={p} was={said(p)} drop={() => drop(p)} save={note => save(p, note)} close={() => { edit(undefined); adder.current?.focus(); }}/> :
      <Row key={p.id} to={p} note={said(p)}>{writable && <button type="button" className="o-act" aria-label={'Edit the link to ' + p.name} onClick={() => { if (!editing || !stays()) edit(p.id); }}><Pencil size={15}/></button>}</Row>)}
    {!uses.length && !quiet && query === undefined && <button type="button" className="o-none" onClick={() => find('')}>Add a library, a service or a site it relies on</button>}</section>;
}

function Note({to, was, drop, save, close}: {to: Project; was: string; drop: () => void; save: (note: string) => Promise<unknown>; close: () => void}) {
  const [note, set] = useState(was), {busy, error, send} = useSend();
  return <form className="o-write-link" data-dirty={note.trim() !== was ? '' : undefined} onSubmit={event => { event.preventDefault(); void send(async () => { if (note.trim() !== was) await save(note.trim()); close(); }); }}>
    <div><Mark id={to.id}/><b>{to.name}</b><button type="button" className="o-drop" onClick={drop}>Remove</button></div>
    <input autoFocus aria-label={'What ' + to.name + ' is for here'} placeholder="What it is for here, optional" maxLength={200} value={note} onChange={event => set(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape' && note.trim() === was) { event.stopPropagation(); event.preventDefault(); close(); } }}/>
    <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>{error && <p role="alert">{error}</p>}</form>;
}

type Repository = {name: string; role?: string; url?: string};
function Repositories({list, save}: {list: Repository[]; save?: (repos: Record<string, {role?: string} | null>) => Promise<unknown>}) {
  const {editing, edit, adder} = useOneForm(), {stays} = useShelf();
  const start = (name: string) => { if (editing === undefined || !stays()) edit(name); };
  const form = (repo?: Repository) => <EditRepository key={repo?.name ?? ''} repo={repo} others={list.map(one => one.name)} save={save!} close={() => edit(undefined)}/>;
  return <>{list.map(repo => save && editing === repo.name ? form(repo) : <div key={repo.name} className="o-link o-repo">{repo.url ? <External url={repo.url} title={repo.name}/> : <code>{repo.name}</code>}{repo.role && <small>{repo.role}</small>}
    {save && <button type="button" className="o-act" aria-label={'Edit ' + repo.name} onClick={() => start(repo.name)}><Pencil size={15}/></button>}</div>)}
    {save && (editing === '' ? form() : <button ref={adder} type="button" className="o-none" onClick={() => start('')}>Add a repository</button>)}</>;
}
function EditRepository({repo, others, save, close}: {repo?: Repository; others: string[]; save: (repos: Record<string, {role?: string} | null>) => Promise<unknown>; close: () => void}) {
  const [name, setName] = useState(''), [role, setRole] = useState(repo?.role ?? ''), {busy, error, send} = useSend(), dirty = !!name || role !== (repo?.role ?? '');
  // Added once more, a repository would lose what is said about it.
  const put = (value: {role?: string} | null) => void send(async () => {
    if (!repo && others.includes(repositoryName(name) ?? '')) throw new Error('This project already has this repository.');
    await save({[repo?.name ?? name.trim()]: value});
    close();
  });
  const escape = (event: React.KeyboardEvent) => { if (event.key === 'Escape' && !dirty) { event.stopPropagation(); event.preventDefault(); close(); } };
  return <form className="edit-project" data-dirty={dirty ? '' : undefined} onKeyDown={escape} onSubmit={event => { event.preventDefault(); put(repo || role.trim() ? {role: role.trim()} : {}); }}>
    {repo ? <code>{repo.name}</code> : <input autoFocus aria-label="Repository" placeholder="github.com/owner/name" maxLength={300} value={name} onChange={event => setName(event.target.value)}/>}
    <input autoFocus={!!repo} aria-label="What it holds" placeholder="What it holds, optional" maxLength={100} value={role} onChange={event => setRole(event.target.value)}/>
    <div className="actions">{repo && <button type="button" className="remove-image" disabled={busy} onClick={() => put(null)}>Remove</button>}<button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !repo && !name.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    {error && <p role="alert">{error}</p>}</form>;
}

type Guidance = {rules: (Rule & {key: string})[]; repos: {repo: string; role: string}[]; tasks: {goal: string; repo: string; status: string; next?: string}[]};
/** What a team project says to agents, read when its details open; null when it could not be read. */
function useGuidance(project: Project) {
  const [read, set] = useState<{id: string; data: Guidance | null}>(), shown = useRef(project.id);
  shown.current = project.id;
  const load = () => request<Guidance>('workspace?' + new URLSearchParams({project: project.id.split(':').at(-1)!})).catch(() => null).then(data => { if (shown.current === project.id) set({id: project.id, data}); });
  useEffect(() => { if (project.scope) void load(); }, [project.id]);
  return {guidance: read?.id === project.id ? read.data : undefined, load};
}

export function About({project: p}: {project: Project}) {
  const {projects, groupFor} = useProjects(), {amend, stays} = useShelf(), writable = useWritable(p), {guidance, load} = useGuidance(p);
  const [managing, manage] = useState<'all' | 'purpose'>(), top = useRef<HTMLDivElement>(null), managed = useRef(managing);
  // A link leads to the other project's details in the same place, which start at their top.
  useEffect(() => { manage(undefined); top.current?.closest('.o-pop')?.scrollTo(0, 0); }, [p.id]);
  // Back from there, the focus is on the whole card, as when it opened.
  useEffect(() => { if (managed.current && !managing) top.current?.closest<HTMLElement>('.o-pop')?.focus(); managed.current = managing; }, [managing]);
  if (managing) return <><button type="button" className="o-back" autoFocus onClick={() => { if (!stays()) manage(undefined); }}><ArrowLeft size={16}/>{p.name}</button><ProjectInfo project={p} writable={writable} done={managing === 'purpose' ? () => manage(undefined) : undefined}/></>;
  const usedBy = projects.filter(other => other.scope === p.scope && other.related?.includes(p.id)), group = groupFor(ruling(p) ?? undefined), shared = Object.values(group?.rules ?? {});
  const back = !!usedBy.length && <section key="back"><h3>Used by</h3>{usedBy.map(o => <Row key={o.id} to={o} note={o.usesFor?.[p.id]}/>)}</section>;
  // Entries of a team project are read apart from the page's data, so they are read again once a change is saved.
  const save = async (said: Parameters<typeof amend>[1]) => { await amend(p, said); if (p.scope) await load(); };
  const rules = p.scope ? Object.fromEntries(guidance?.rules.map(({key, ...rule}) => [key, rule]) ?? []) : p.rules ?? {};
  const links = p.links ?? [], repos: Repository[] = [...links.map(link => ({name: link.title, ...link})), ...(guidance?.repos ?? []).filter(r => !links.some(link => link.title === r.repo)).map(r => ({name: r.repo, role: r.role}))];
  // A team's rules can be changed only once they are read, or a new one would look like the only one.
  const known = !p.scope || !!guidance, ruled = Object.keys(rules).length;
  return <div className="o-about" ref={top} key={p.id}><header><Mark id={p.id}/><h2>{p.name}</h2><Tip label="Name, logo and access"><button type="button" className="o-act" aria-label="Manage project" onClick={() => { if (!stays()) manage('all'); }}><Ellipsis size={18}/></button></Tip></header>
    {p.description ? <p>{p.description}</p> : writable && <button type="button" className="o-none" onClick={() => { if (!stays()) manage('purpose'); }}>Say what this project is for</button>}
    {/* A library opens with who depends on it, which is what a change there puts at risk. */}
    {!p.related?.length && back}<Uses key="uses" project={p} quiet={!!usedBy.length}/>{!!p.related?.length && back}
    <div className="o-folds">
      {guidance === null ? <p role="alert">Could not read the rules for agents. Reload the page to try again.</p> : (writable || !!ruled) &&
        <Fold title="Rules for agents" count={ruled}>{known ? <Rules rules={rules} hint="What agents do in this project" save={writable ? rules => save({rules}) : undefined}/> : <p>Reading the rules…</p>}</Fold>}
      {group && !!(shared.length || group.description) && <Fold title={'From the group ' + group.name} count={shared.length}>{group.description && <p>{group.description}</p>}<Rules rules={group.rules}/></Fold>}
      {(writable || !!repos.length) && <Fold title="Repositories" count={repos.length}><Repositories list={repos} save={writable ? repos => save({repos}) : undefined}/></Fold>}
      {!!guidance?.tasks.length && <Fold title="Agent tasks in progress" count={guidance.tasks.length}>{guidance.tasks.map((t, i) => <p key={i}>{t.goal}<small>{[t.status, t.repo, t.next].filter(Boolean).join(' · ')}</small></p>)}</Fold>}</div></div>;
}

export function AboutGroup({group, close}: {group: Group; close: () => void}) {
  const {projects} = useProjects(), {setSettings} = useShelf(), tools = toolsOf(group.id, projects), rules = Object.keys(group.rules).length;
  const settings = (event: MouseEvent, telling = false) => { single(event); close(); setSettings(group.id, telling); };
  return <div className="o-about"><header><h2>{group.name}</h2><Tip label="Group settings"><button type="button" className="o-act" aria-label="Group settings" onClick={event => settings(event)}><Ellipsis size={18}/></button></Tip></header>
    {group.description ? <p>{group.description}</p> : (!group.scope || group.mine) && <button type="button" className="o-none" onClick={event => settings(event, true)}>Say what these projects are for</button>}
    {!!tools.length && <section><h3>Shared tools</h3>{tools.map(t => <Row key={t.project.id} to={t.project} note={t.users === t.of ? 'Used by all ' + t.of : `Used by ${t.users} of ${t.of}`}/>)}</section>}
    {!!rules && <div className="o-folds"><Fold title="Rules for agents in every project here" count={rules}><Rules rules={group.rules}/></Fold></div>}</div>;
}
