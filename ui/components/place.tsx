// What stands beside a list: where the person is, whose and which work the list shows, and what there is to know about the project, the group or all of them.
import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Layers, Pencil, Plus } from 'lucide-react';
import { closed, isDocument, ruling } from '../project-model.mjs';
import { EditRepository, LinkedProject, Note, useGroupWritable, useGuidance, useWritable, type Repository, type SaveRepository } from './about';
import { InBeside } from './beside';
import { Tip, useOneForm } from './controls';
import { age, isLive, paper, time, useDesk, waiting, working } from './desk';
import { useLinks } from './detail';
import { Flyout } from './flyout';
import { Glyph, Ring, type GlyphName } from './glyphs';
import { Spin, typeOf } from './list';
import { Manage } from './manage';
import { archived, completed, others, place, placePath, recordKey, recordPath, useProjects, type Group, type Project, type RecordItem, type Rule } from './model';
import { Tie } from './overview';
import { People } from './people';
import { Rules } from './project';
import { Mark, SubtaskList } from './rows';
import { Cover, toolsOf, useShelf } from './shelf';
import { recent, Switches, useView } from './view';

/** A titled card. What adds to it stands at the end of its title and shows under the pointer. */
const Part = ({title, add, children}: {title?: string; add?: ReactElement; children: ReactNode}) => <section>{title && <h3>{title}{add}</h3>}<div className="o-box">{children}</div></section>;
/** Something that is not there yet, and the one press that adds it. */
const Missing = ({label, ...button}: {label: string} & ComponentProps<'button'>) => <button type="button" className="o-line-fact" data-quiet {...button}><Glyph name="add" size={20}/><span>{label}</span></button>;
const Edit = (button: ComponentProps<'button'>) => <button type="button" className="o-act" {...button}><Pencil size={15}/></button>;
/** A line that leads somewhere, and over its end the pencil that changes it. */
const Can = ({edit, children}: {edit?: ReactNode; children: ReactNode}) => edit ? <div className="o-can">{children}{edit}</div> : <>{children}</>;
/** What is needed now and then, behind one line of the card. */
const More = ({icon, title, count, children}: {icon: GlyphName; title: string; count: number; children: ReactNode}) => <Flyout label={title} title={title}
  trigger={<button type="button" className="o-line-fact"><Glyph name={icon} size={20}/><span>{title}</span>{!!count && <small>{count}</small>}</button>}>{children}</Flyout>;

/** The first ones of a long list, and the rest behind one line. */
function Few<T>({list, most, children}: {list: T[]; most: number; children: (one: T) => ReactNode}) {
  const [all, set] = useState(false), long = list.length > most + 1, cut = long && !all ? most : list.length;
  return <>{list.slice(0, cut).map(children)}{long && <button type="button" className="o-line-fact" data-quiet aria-expanded={all} onClick={() => set(!all)}><i className="o-ic"/><span>{all ? 'Show fewer' : list.length - cut + ' more'}</span><ChevronDown size={14}/></button>}</>;
}

/** The large mark and the name under it. A press on the name copies the link, as on the id of a record. */
function Named({mark, name, link, children}: {mark: ReactNode; name: string; link?: string; children?: ReactNode}) {
  const {copy} = useDesk();
  return <div className="o-ident"><span className="o-big">{mark}</span>
    {link ? <Tip label="Copy link"><button type="button" className="o-ref" onClick={() => copy(link, 'Link copied')}>{name}</button></Tip> : <h2 className="o-ref">{name}</h2>}{children}<People/></div>;
}

/** What agents do right now, for everyone: like the plans, it stays as it is whoever the list is narrowed to. Today has them in its list already. */
function AtWork() {
  const {items} = useProjects(), {here} = useDesk(), live = place.tab === 'today' ? [] : items.filter(i => isLive(i) && here(i));
  return live.length ? <Part title="Working now"><Few list={live} most={4}>{i => <Tie key={recordKey(i)} icon={<Spin/>} href={recordPath(i)} title={i.working!.executor + ' for ' + i.working!.holder} end={<span className="o-live">{age(i.working!.since)}</span>}>{i.title}</Tie>}</Few></Part> : null;
}

/** How far each plan is. A press shows its tasks, wherever they are: today, in the backlog or finished. */
function Plans({project}: {project: Project}) {
  const {items} = useProjects(), latest = (list: RecordItem[]) => Math.max(...list.map(i => time(i.updatedAt)));
  const plans = [...Map.groupBy(items.filter(i => i.project === project.id && i.plan && !isDocument(i.kind)), i => i.plan!)].filter(([, list]) => !list.every(closed)).sort(([, a], [, b]) => latest(b) - latest(a));
  return plans.length ? <Part title="Plans"><Few list={plans} most={4}>{([name, list]) => { const done = list.filter(closed).length; return <Flyout key={name} className="subtasks" label={name} title={name} note={`${done} of ${list.length} done`}
    trigger={<button type="button" className="o-line-fact" title={name}><Ring done={done / list.length}/><span>{name}</span><small>{done} of {list.length}</small></button>}><SubtaskList list={list}/></Flyout>; }}</Few></Part> : null;
}

/** The form of one repository, or of one more. */
const RepositoryCard = ({repo, list, save, trigger}: {repo?: Repository; list: Repository[]; save: SaveRepository; trigger: ReactElement}) => <Flyout label={repo ? 'Edit ' + repo.name : 'Add a repository'} title={repo?.name ?? 'Add a repository'} trigger={trigger}>{close =>
  <EditRepository repo={repo} others={list.map(one => one.name)} save={save} close={close}/>}</Flyout>;

function Repositories({list, save, adder}: {list: Repository[]; save?: SaveRepository; adder: React.RefObject<HTMLButtonElement | null>}) {
  // The host and the owner are the same for nearly all of them, so they are named only where a name alone would not do.
  const short = (name: string) => { const last = name.split('/').at(-1)!; return list.filter(r => r.name.split('/').at(-1) === last).length > 1 ? name.split('/').slice(-2).join('/') : last; };
  return list.length ? <Part title="Repositories" add={save && <RepositoryCard list={list} save={save} trigger={<button ref={adder} type="button" className="o-act" aria-label="Add a repository"><Plus size={16}/></button>}/>}>
    <Few list={list} most={4}>{repo => <Can key={repo.name} edit={save && <RepositoryCard repo={repo} list={list} save={save} trigger={<Edit aria-label={'Edit ' + repo.name}/>}/>}>
      {repo.url ? <Tie icon={/github\.com/.test(repo.name) ? 'github' : 'code'} href={repo.url} out title={[repo.name, repo.role].filter(Boolean).join(' · ')} end={repo.role}>{short(repo.name)}</Tie> :
        <div className="o-repo"><code>{repo.name}</code>{repo.role && <small>{repo.role}</small>}</div>}</Can>}</Few></Part> : null;
}

// The last link on its way to the server. The card may close and open anew before it is there.
let linking: Promise<void> | undefined;
/** The projects it uses and those that use it, each with a few words on what for. A link is kept once, by the project that uses the other. */
function Linked({project, usedBy, writable}: {project: Project; usedBy: Project[]; writable: boolean}) {
  const {projects} = useProjects(), {failed, undoable, outdate} = useDesk(), {amend, stays} = useShelf();
  const [query, find] = useState<string>(), {editing, edit, adder} = useOneForm();
  const uses = (project.related ?? []).flatMap(id => projects.find(p => p.id === id) ?? []), said = (to: Project) => project.usesFor?.[to.id] ?? '';
  const missing = editing && !project.related?.includes(editing) ? projects.find(p => p.id === editing) : undefined;
  if (missing) uses.push(missing);
  const words = query?.trim().toLowerCase() ?? '', free = projects.filter(p => p.scope === project.scope && p.id !== project.id && !project.related?.includes(p.id) && p.name.toLowerCase().includes(words)).slice(0, 6);
  const save = (to: Project, note: string | null) => amend(project, {uses: {[to.id]: note}}), link = (to: Project) => project.id + ' ' + to.id;
  const stop = () => find(undefined), found = useRef<HTMLDivElement>(null);
  // What is found stands under the field, which may be at the very end of the card.
  useLayoutEffect(() => { found.current?.scrollIntoView({block: 'nearest'}); }, [query]);
  function add(to: Project) { if (editing && stays()) return; stop(); edit(to.id); linking = save(to, '').then(() => undoable('Linked to ' + to.name, () => save(to, null), [link(to)]), failed); }
  function drop(to: Project) { const note = said(to); edit(undefined); save(to, null).then(() => undoable('No longer linked to ' + to.name, () => save(to, note)), failed); }
  // Undo of the link would take these words along, so it goes before they are sent, also where the link itself is still on its way.
  async function write(to: Project, note: string) { await linking; return outdate(link(to), () => save(to, note)); }
  return <>
    {!uses.length && !usedBy.length && <p>A library, a service or a site this project relies on.</p>}
    {!!uses.length && <h4>Uses</h4>}{uses.map(p => writable && editing === p.id ? <Note key={p.id} to={p} was={said(p)} drop={p === missing ? undefined : () => drop(p)} save={note => write(p, note)} close={() => edit(undefined)}/> :
      <LinkedProject key={p.id} to={p} note={said(p)} edit={writable && <Edit aria-label={'Edit the link to ' + p.name} onClick={() => { if (!editing || !stays()) edit(p.id); }}/>}/>)}
    {writable && (query === undefined ? <Missing ref={adder} label="Add a project it uses" onClick={() => { if (!stays()) find(''); }}/> :
      <div ref={found} className="o-find"><input type="search" autoFocus aria-label="Find a project" placeholder="Which project does it use?" value={query} onChange={event => find(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && free[0]) { event.preventDefault(); add(free[0]); } if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); stop(); } }}/>
        {free.map(p => <button key={p.id} type="button" onClick={() => add(p)}><Mark id={p.id}/><span>{p.name}</span></button>)}{!free.length && <small>{words ? 'No other project with this name' : 'No other project to link'}</small>}</div>)}
    {!!usedBy.length && <h4>Used by</h4>}{usedBy.map(o => <LinkedProject key={o.id} to={o} note={o.usesFor?.[project.id]}/>)}</>;
}

/** How the list on screen spreads over projects, in the order of the project list at the left. A press opens the same list of one of them.
 * What is picked changes the numbers and leaves the lines where they are. */
function Projects({list, all}: {list: Project[]; all?: boolean}) {
  const {items, fold, projectLabel} = useProjects(), {here, theirs, isNext, pile, backlog, isMe} = useDesk(), {only} = useView(), {tab} = place, mine = !place.person || isMe(place.person);
  const there = tab === 'backlog' ? fold(items.filter(i => backlog(i) && here(i))) :
    items.filter(i => here(i) && (tab === 'documents' ? paper(i) && !archived(i) : tab === 'history' ? completed(i) || i.comments.some(recent) : waiting(i) || working(i) || isNext(i)));
  // Finished work only grows, so there a number says nothing.
  const left = tab === 'history' ? [] : tab === 'backlog' ? pile(backlog).filter(i => !only || typeOf(i) === only) :
    there.filter(i => tab === 'documents' ? theirs(i) || theirs(i, i.creator) : waiting(i) ? mine && theirs(i, place.person) : theirs(i));
  const having = new Set(there.map(i => i.project)), count = Map.groupBy(left, i => i.project), shown = all ? list.filter(p => having.has(p.id)) : list;
  return shown.length ? <Part title="Projects"><Few list={shown} most={8}>{p => <Tie key={p.id} icon={<Mark id={p.id}/>} href={placePath({...place, group: undefined, project: p.id})} end={count.get(p.id)?.length}>{projectLabel(p, shown)}</Tie>}</Few></Part> : null;
}

/** `back`: the settings were open a moment ago, so the keyboard comes back to their button. */
const Settings = ({label, run, back}: {label: string; run: () => void; back: boolean}) => <Tip label={label}><button type="button" className="o-round" autoFocus={back} aria-label={label} onClick={run}><Glyph name="settings" size={19}/></button></Tip>;
type Managing = 'all' | 'purpose' | undefined;
function useManaging() {
  const [managing, set] = useState<Managing>(), managed = useRef(false), {stays} = useShelf();
  if (managing) managed.current = true;
  return {managing, manage: (next: Managing) => { if (!next || !stays()) set(next); }, back: managed.current};
}

function OfProject({project: p}: {project: Project}) {
  const {projects, groupFor, workspace, workspaceLabel} = useProjects(), {amend} = useShelf(), links = useLinks(), writable = useWritable(p), {guidance, load} = useGuidance(p);
  const {managing, manage, back} = useManaging();
  const group = groupFor(p.group), ruled = groupFor(ruling(p) ?? undefined), shared = Object.keys(ruled?.rules ?? {}).length, usedBy = projects.filter(o => o.scope === p.scope && o.related?.includes(p.id));
  // Entries of a team project are read apart from the page's data, so they are read again once a change is saved.
  const save = async (said: Parameters<typeof amend>[1]) => { await amend(p, said); if (p.scope) await load(); };
  const rules: Record<string, Rule> = p.scope ? Object.fromEntries(guidance?.rules.map(({key, ...rule}) => [key, rule]) ?? []) : p.rules ?? {}, own = Object.keys(rules).length;
  const repos: Repository[] = [...(p.links ?? []).map(link => ({name: link.title, ...link})), ...(guidance?.repos ?? []).filter(r => !p.links?.some(link => link.title === r.repo)).map(r => ({name: r.repo, role: r.role}))];
  // When the trigger disappears the popover returns focus to an unrelated button. Go on from the plus instead.
  const adder = useRef<HTMLButtonElement>(null);
  const saveRepo: SaveRepository = async change => {
    await save({repos: change});
    if (!repos.length || Object.values(change).includes(null)) requestAnimationFrame(() => adder.current?.focus({preventScroll: true}));
  };
  if (managing) return <Manage project={p} writable={writable} telling={managing === 'purpose'} done={() => manage(undefined)}/>;
  // A team's rules can be changed only once they are read, or a new one would look like the only one.
  const known = !p.scope || !!guidance, seen = others(p, workspace(p.scope)), tied = usedBy.length + (p.related ?? []).filter(id => projects.some(o => o.id === id)).length;
  const inherited = ruled && !ruled.personal && !!(shared || ruled.description), hasRules = writable || !!own || inherited;
  return <>
    <header>{(writable || !p.scope) && <Settings label="Project settings" back={back} run={() => manage('all')}/>}</header>
    <Named mark={<Mark id={p.id}/>} name={p.name} link={links.project(p)}>
      {p.scope && (workspaceLabel(p.scope) || !writable) && <small>{[workspaceLabel(p.scope), !writable && 'Read only'].filter(Boolean).join(' · ')}</small>}
      {group && <a className="o-up" href={placePath({...place, project: undefined, group: group.id})}>{group.name}<ChevronRight size={13}/></a>}
      {p.description && <p>{p.description}</p>}
      {seen && <span className="o-private"><Glyph name={seen.length ? 'team' : 'lock'} size={14}/>{seen.length ? 'Shared with ' + seen.map(m => m.name).join(', ') : 'Only you see it'}</span>}</Named>
    <Switches/><AtWork/><Plans project={p}/>
    <Repositories list={repos} adder={adder} save={writable ? saveRepo : undefined}/>
    {(hasRules || !!tied || guidance === null || !!guidance?.tasks.length) && <Part>
      {writable && !p.description && <Missing label="Say what this project is for" aria-expanded={false} onClick={() => manage('purpose')}/>}
      {writable && !repos.length && <RepositoryCard list={repos} save={saveRepo} trigger={<Missing ref={adder} label="Add a repository"/>}/>}
      {(writable || !!tied) && <More icon="linked" title="Linked projects" count={tied}><Linked project={p} usedBy={usedBy} writable={writable}/></More>}
      {guidance === null && <p role="alert">Could not read the rules for agents. Reload the page to try again.</p>}
      {hasRules && (guidance !== null || inherited) && <More icon="rules" title="Rules for agents" count={own + shared}>
        {known && !own && !inherited && <p>Agents read them before they start work here.</p>}
        {known ? <Rules rules={rules} hint="What agents do in this project" save={writable ? rules => save({rules}) : undefined}/> : guidance === undefined && <p>Reading the rules…</p>}
        {inherited && <><h4>From {ruled.name}</h4>{ruled.description && <p className="o-purpose">{ruled.description}</p>}<Rules rules={ruled.rules}/></>}</More>}
      {!!guidance?.tasks.length && <More icon="prompt" title="Agent tasks" count={guidance.tasks.length}>{guidance.tasks.map((t, i) => <div key={i} className="rule">{t.goal}<small>{[t.status, t.repo, t.next].filter(Boolean).join(' · ')}</small></div>)}</More>}</Part>}
  </>;
}

function OfGroup({group}: {group: Group}) {
  const {projects, workspaceLabel} = useProjects(), {nodeOf, edit} = useShelf(), node = nodeOf(group.id)!, tools = toolsOf(group.id, projects), writable = useGroupWritable(group);
  const {managing, manage, back} = useManaging(), ruled = Object.keys(group.rules).length;
  if (managing) return <Manage node={node} writable={writable} telling={managing === 'purpose'} done={() => manage(undefined)}/>;
  const hasRules = !group.personal && (writable || !!ruled);
  return <>
    <header><Settings label="Group settings" back={back} run={() => manage('all')}/></header>
    <Named mark={<Cover node={node}/>} name={group.name}>{workspaceLabel(group.scope) && <small>{workspaceLabel(group.scope)}</small>}{group.description && <p>{group.description}</p>}</Named>
    <Switches/><AtWork/><Projects list={node.list}/>
    {(writable && !group.description || hasRules || !!tools.length) && <Part>
      {writable && !group.description && <Missing label="Say what these projects are for" aria-expanded={false} onClick={() => manage('purpose')}/>}
      {!!tools.length && <More icon="tools" title="Shared tools" count={tools.length}>{tools.map(t => <Tie key={t.project.id} icon={<Mark id={t.project.id}/>} href={placePath({project: t.project.id, tab: 'today'})} note={t.users === t.of ? 'Used by all ' + t.of : `Used by ${t.users} of ${t.of}`}>{t.project.name}</Tie>)}</More>}
      {hasRules && <More icon="rules" title="Rules for agents" count={ruled}>{!ruled && <p>Agents read them before they start work in any project here.</p>}<Rules rules={group.rules} hint="What agents do in every project here" save={writable ? rules => edit(group.id, {rules}) : undefined}/></More>}</Part>}
  </>;
}

function OfAll() {
  const {main, rest} = useShelf();
  return <>
    <header/>
    <Named mark={<i className="o-tile"><Layers size={30} strokeWidth={1.6}/></i>} name="All projects"/>
    <Switches/><AtWork/><Projects list={[...main, ...rest].flatMap(node => node.list)} all/>
  </>;
}

export function BesideList() {
  const {project, group} = useProjects(), lost = !project && !group && (place.project || place.group);
  return lost ? null : <InBeside>{project ? <OfProject key={project.id} project={project}/> : group ? <OfGroup key={group.id} group={group}/> : <OfAll/>}</InBeside>;
}
