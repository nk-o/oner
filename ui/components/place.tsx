// What stands beside a list: where the person is, whose and which work the list shows, and what there is to know about the project, the group or all of them.
import { useContext, useLayoutEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Compass, Ellipsis, Layers, Pencil, Plus } from 'lucide-react';
import { closed, isDocument, ruling } from '../project-model.mjs';
import { EditRepository, LinkedProject, Note, useGroupWritable, useGuidance, useWritable, type Repository, type SaveRepository } from './about';
import { InBeside, useBeside } from './beside';
import { Ends, useFollow } from './board';
import { Chip } from './choose';
import { atEnd, Refused, Tip, useOneForm, useSend } from './controls';
import { age, day, isLive, paper, time, useDesk, waiting, working } from './desk';
import { useLinks } from './detail';
import { Flyout } from './flyout';
import { Glyph, Ring, Sign, type GlyphName } from './glyphs';
import { activity, Weeks } from './growth';
import { Asked, Spin, typeOf } from './list';
import { Manage } from './manage';
import { archived, completed, others, place, placePath, recordKey, recordPath, talk, useProjects, type Group, type Project, type RecordItem, type Rule, type Snapshot } from './model';
import { Tie } from './overview';
import type { Branch, Product } from './parts';
import { People } from './people';
import { connections } from './map';
import { enter, leave, recentFeature } from './product';
import { Base, OfProducts } from './products';
import { Rules } from './project';
import { Mark, SubtaskList } from './rows';
import { Phone } from './sheet';
import { Cover, toolsOf, useShelf } from './shelf';
import { Status } from './status';
import { change, navigate, post } from './store';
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
  const {items, part} = useProjects(), {light} = useDesk(), latest = (list: RecordItem[]) => Math.max(...list.map(i => time(i.updatedAt)));
  const on = place.tab === 'product' && part, map = place.view === 'map';
  const plans = [...Map.groupBy(items.filter(i => i.project === project.id && i.plan && !isDocument(i.kind)), i => i.plan!)].filter(([, list]) => on ? list.some(i => on.own.includes(i) || on.touched.includes(i)) : !list.every(closed)).sort(([, a], [, b]) => latest(b) - latest(a));
  return plans.length ? <Part title="Plans"><Few list={plans} most={4}>{([name, list]) => { const done = list.filter(closed).length, line = <button key={name} type="button" className="o-line-fact" title={name} onClick={map ? () => light({plan: name}) : undefined}><Ring done={done / list.length}/><span>{name}</span><small>{done} of {list.length}</small></button>;
    return map ? line : <Flyout key={name} className="subtasks" label={name} title={name} note={`${done} of ${list.length} done`}
    trigger={line}><SubtaskList list={list}/></Flyout>; }}</Few></Part> : null;
}

function Parts({product}: {product: Product}) {
  const {part, fold} = useProjects(), {matching, backlog} = useDesk(), {only} = useView(), list = new Set(matching(backlog,true));
  function line(p?: Branch) {
    const id = p?.id ?? 'none', selected = id === place.part, count = fold((p?.own ?? product.loose).filter(i => list.has(i))).filter(i => !only || typeOf(i) === only).length;
    return <button key={id} className="o-line-fact" aria-pressed={selected} title={p?.name} style={{paddingLeft: 10 + ((p?.path.length ?? 1) - 1) * 14}}
      onClick={() => navigate(placePath({...place, part: selected ? undefined : id}))}><Sign part={p}/><span>{p?.name ?? 'No part'}</span><small>{count}</small></button>;
  }
  return <Part title="Parts">{product.all.filter(p => !p.parent || part?.path.some(a => a.id === p.parent)).map(line)}{(product.loose.length > 0 || place.part === 'none') && line()}</Part>;
}

type Correction = Pick<Branch,'name'|'what'|'keep'|'course'>;
function correct(part: Branch, project: Project, team: string, track: ReturnType<typeof useDesk>['track'], fields: Partial<Correction>) {
  const before = Object.fromEntries(Object.keys(fields).map(key => [key, part[key as keyof Correction]]));
  const replay = (patch: Partial<Correction>, was: Partial<Correction>) => ({
    apply: (data: Snapshot) => ({...data, projects: data.projects.map(p => p.id !== project.id ? p : {...p, map: p.map?.map(a => a.id === part.id ? {...a,...patch} : a)})}),
    send: () => post('/api/projects', {action: 'map', team, project: project.id, parts: {[part.id]: patch}, before: {[part.id]: was}}),
  });
  const redo = replay(fields,before), saving = change(redo.apply,redo.send,true);
  track('Changed · ' + part.name, saving, replay(before,fields), redo);
  return saving;
}

function Correct({part, index, close}: {part: Branch; index?: number; close: () => void}) {
  const {project, workspace} = useProjects(), {track} = useDesk(), {send, busy, error} = useSend();
  const [was] = useState(part), rule = index === undefined ? undefined : was.keep[index];
  const [field, edit] = useState<'name'|'what'|'keep'|undefined>(index === undefined ? undefined : 'keep');
  const [text, write] = useState(rule?.text ?? ''), [why, explain] = useState(rule?.why ?? '');
  if (!field) return <>{(['name','what'] as const).map(key => <button key={key} className="o-line-fact" onClick={() => { edit(key); write(was[key]); }}>{key === 'name' ? 'Rename' : 'Edit description'}</button>)}</>;
  const label = field === 'name' ? 'Name' : field === 'what' ? 'Description' : 'Must stay true';
  const dirty = text !== (field === 'keep' ? rule?.text ?? '' : was[field]) || why !== (rule?.why ?? '');
  function save(remove = false) {
    // A refusal has shown what the part says now, so the next save starts from that.
    const from = error ? part : was, keep = [...from.keep], at = rule ? keep.findIndex(r => r.text === rule.text) : -1;
    keep.splice(at < 0 ? keep.length : at,1,...(remove ? [] : [{text: text.trim(), ...(why.trim() && {why: why.trim()})}]));
    void send(async () => {
      await correct(from,project!,workspace(project!.scope)!.version,track,index === undefined ? {[field!]: text.trim()} : {keep});
      close();
    });
  }
  return <form className="edit-project" data-dirty={dirty || undefined} data-typed={dirty && field === 'name' || undefined} onSubmit={e => { e.preventDefault(); save(); }}>
    {field === 'name' ? <input autoFocus aria-label={label} maxLength={80} value={text} readOnly={busy} onChange={e => write(e.target.value)}/> :
      <textarea autoFocus onFocus={atEnd} aria-label={label} placeholder={label} maxLength={300} value={text} readOnly={busy} onChange={e => write(e.target.value)}/>}
    {field === 'keep' && <input aria-label="Why" placeholder="Why, optional" maxLength={300} value={why} readOnly={busy} onChange={e => explain(e.target.value)}/>}
    <div className="actions">{rule && <button type="button" className="remove-image" disabled={busy} onClick={() => save(true)}>Remove</button>}
      <button type="button" disabled={busy} onClick={close}>Cancel</button><button className="primary" disabled={busy || !dirty || field !== 'what' && !text.trim()}>Save</button></div><Refused error={error}/>
  </form>;
}

function AboutPart({part, project}: {part: Branch; project: Project}) {
  const writable = useWritable(project), {track, failed} = useDesk(), {workspace, fold} = useProjects();
  const courses = {develop: 'Develop', keep: 'Keep as is', leave: 'Leave alone', '': 'None'}, value = part.course ?? '', text = courses[value as keyof typeof courses];
  const [more, expand] = useState(false), icon = <Compass size={18}/>, days = Math.floor((Date.now() - time(part.checkedAt)) / day);
  return <><header>{writable && <Flyout label="Edit part" title={part.name} trigger={<button className="o-round" aria-label="Edit part"><Ellipsis size={19}/></button>}>{close => <Correct part={part} close={close}/>}</Flyout>}</header>
    <Named mark={<Sign part={part} size={32}/>} name={part.name}><small>{project.name}</small></Named>
    <Part>{writable ? <Chip named field={{key:'course', label:'Course', icon, value, text, empty:'Course', groups:[Object.entries(courses).map(([value,label]) => ({value,label}))],
      set: next => { if (next !== value) correct(part,project,workspace(project.scope)!.version,track,{course: next || null}).catch(failed); }}}/> :
      <span className="o-line-fact">{icon}<span>Course</span><small>{text}</small></span>}</Part>
    {(writable || !!part.keep.length) && <Part title="Must stay true"><Few list={part.keep.map((rule,index) => ({...rule,index}))} most={more ? 20 : 6}>{({text,why,index}) => {
      const rule = <><Check size={16}/><span>{text}{why && <small>{why}</small>}</span></>;
      return writable ? <Flyout key={index} label="Edit rule" title="Must stay true" trigger={<button className="s-rule">{rule}</button>}>{close => <Correct part={part} index={index} close={close}/>}</Flyout> : <div key={index} className="s-rule">{rule}</div>;
    }}</Few>{writable && part.keep.length < 20 && <Flyout label="Add a rule" title="Add a rule" trigger={<Missing label="Add a rule" onClick={() => expand(true)}/>}>{close => <Correct part={part} index={part.keep.length} close={close}/>}</Flyout>}</Part>}
    {!!(part.own.length || part.touched.length) && <Part title="Tasks"><Few list={[...fold(part.own),...fold(part.touched)]} most={4}>{i => <Tie key={i.uuid} href={recordPath(i)} icon={<Status value={i.status} standalone/>}>{i.title}</Tie>}</Few></Part>}
    {part.checkedAt && <p className="s-checked">Compared with the code {days < 1 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago'}</p>}</>;
}

function OfProduct({project}: {project: Project}) {
  const {part, product, items, fold} = useProjects(), {pickedTask, lit, light} = useDesk(), [asked, ask] = useState('');
  const questions = (part ? [...part.own,...part.touched] : product?.tasks ?? []).filter(i => i.question);
  const latest = product?.all.filter(p => p.parent && !p.features && recentFeature(p,7) && (!part || p !== part && p.path.includes(part))).sort((a,b) => time(b.since) - time(a.since)) ?? [];
  const {lower} = useBeside();
  useFollow();
  const node = part ? undefined : product?.top.find(p => p.id === lit.node), held = lit.task ? undefined : node, above = lit.task ? node : undefined;
  const back = <><header/><button className="s-back" onClick={() => { light(above ? {node: above.id} : {}); lower(); }}>Back to {above?.name ?? 'the map'}</button></>;
  const ends = product && !part && {links: connections(product), spots: new Map(product.top.map(p => [p.id, {sign: <Sign part={p}/>, name: p.name}]))};
  if (held && ends) return <>{back}<Named mark={<Sign part={held} size={32}/>} name={held.name}>{held.what && <p>{held.what}</p>}<button className="o-chip o-stand" onClick={e => enter(held, e)}>Open {held.name}</button></Named>
    <Ends held={held.id} {...ends}/>{!!project.changes?.length && <Part title="Changes"><Weeks weeks={activity(product!).weeks.get(held)!} named/></Part>}
    {!!held.own.length && <Part title="Tasks"><Few list={fold(held.own)} most={4}>{i => <button key={i.uuid} type="button" className="o-tie" onClick={() => light({node: held.id, task: i.uuid})}><i className="o-ic"><Status value={i.status} standalone/></i><span>{i.title}</span></button>}</Few></Part>}</>;
  if (lit.plan) {
    const list = items.filter(i => i.project === project.id && i.plan === lit.plan && !isDocument(i.kind)).sort((a,b) => Number(closed(a)) - Number(closed(b))), done = list.filter(closed).length;
    return <>{back}<Named mark={<Ring done={done / list.length}/>} name={lit.plan}><small>{done} of {list.length} done</small></Named>
      <Part title="Tasks"><Few list={list} most={8}>{i => <Tie key={i.uuid} href={recordPath(i)} icon={<Status value={i.status} standalone/>}>{i.title}</Tie>}</Few></Part></>;
  }
  if (pickedTask) return <>{back}
    <Named mark={<Status value={pickedTask.status}/>} name={pickedTask.title}><small>{project.name}</small><a className="o-chip o-stand" href={recordPath(pickedTask)}>Open task</a></Named>
    <Part title="Parts">{product!.parts(pickedTask).map((p,n) => <Tie key={p.id} icon={<Sign part={p}/>} href={placePath({...place,part:p.id})} note={p.path.at(-2)?.name} end={n ? 'Touches' : 'About'}>{p.name}</Tie>)}</Part></>;
  return <>{part ? <AboutPart key={part.id} part={part} project={project}/> : <><header/><Named mark={<Mark id={project.id}/>} name={project.name} link={location.href}>{project.readOnly && <small>Read only</small>}</Named></>}
    {!!questions.length && <Part title="Waiting on you">{questions.map(i => <Asked key={i.uuid} item={i} shown={asked === i.uuid} show={on => ask(on ? i.uuid : '')}/>)}</Part>}
    {!part && <AtWork/>}{ends && place.view === 'map' && <Base {...ends} of="parts"/>}<Plans project={project}/>
    {!!latest.length && <Part title="New this week"><Few list={latest} most={4}>{p => <Tie key={p.id} icon={<Sign part={p.path[0]}/>} node={'new ' + p.id} onClick={leave} href={placePath({...place,view:'features',part:p.id})}>{p.name}</Tie>}</Few></Part>}
    {!part && !!product?.loose.length && <Part><Tie icon="back" href={placePath({...place,tab:'backlog',part:'none'})} end={product.loose.length}>Not on the map</Tie></Part>}</>;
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
  const phone = useContext(Phone);
  const {projects} = useProjects(), {failed, outdate} = useDesk(), {amend, stays} = useShelf();
  const [query, find] = useState<string>(), {editing, edit, adder} = useOneForm();
  const uses = (project.related ?? []).flatMap(id => projects.find(p => p.id === id) ?? []), said = (to: Project) => project.usesFor?.[to.id] ?? '';
  const missing = editing && !project.related?.includes(editing) ? projects.find(p => p.id === editing) : undefined;
  if (missing) uses.push(missing);
  const words = query?.trim().toLowerCase() ?? '', free = projects.filter(p => p.scope === project.scope && p.id !== project.id && !project.related?.includes(p.id) && p.name.toLowerCase().includes(words)).slice(0, 6);
  const save = (to: Project, note: string | null) => amend(project, {uses: {[to.id]: note}}), link = (to: Project) => project.id + ' ' + to.id;
  const stop = () => find(undefined), found = useRef<HTMLDivElement>(null);
  // What is found stands under the field, which may be at the very end of the card.
  useLayoutEffect(() => { found.current?.scrollIntoView({block: 'nearest'}); }, [query]);
  function add(to: Project) { if (editing && stays()) return; stop(); edit(to.id); linking = save(to, '').then(() => {}, failed); }
  function drop(to: Project) { edit(undefined); save(to, null).catch(failed); }
  // Undo of the link would take these words along, so it goes before they are sent, also where the link itself is still on its way.
  async function write(to: Project, note: string) { await linking; return outdate(link(to), () => save(to, note)); }
  return <>
    {!uses.length && !usedBy.length && <p>A library, a service or a site this project relies on.</p>}
    {!!uses.length && <h4>Uses</h4>}{uses.map(p => writable && editing === p.id ? <Note key={p.id} to={p} was={said(p)} drop={p === missing ? undefined : () => drop(p)} save={note => write(p, note)} close={() => edit(undefined)}/> :
      <LinkedProject key={p.id} to={p} note={said(p)} edit={writable && <Edit aria-label={'Edit the link to ' + p.name} onClick={() => { if (!editing || !stays()) edit(p.id); }}/>}/>)}
    {writable && (query === undefined ? <Missing ref={adder} label="Add a project it uses" onClick={() => { if (!stays()) find(''); }}/> :
      <div ref={found} className="o-find"><input type="search" autoFocus={!phone} aria-label="Find a project" placeholder="Which project does it use?" value={query} onChange={event => find(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && free[0]) { event.preventDefault(); add(free[0]); } if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); stop(); } }}/>
        {free.map(p => <button key={p.id} type="button" onClick={() => add(p)}><Mark id={p.id}/><span>{p.name}</span></button>)}{!free.length && <small>{words ? 'No other project with this name' : 'No other project to link'}</small>}</div>)}
    {!!usedBy.length && <h4>Used by</h4>}{usedBy.map(o => <LinkedProject key={o.id} to={o} note={o.usesFor?.[project.id]}/>)}</>;
}

/** How the list on screen spreads over projects, in the order of the project list at the left. A press opens the same list of one of them.
 * What is picked changes the numbers and leaves the lines where they are. */
function Projects({list, all}: {list: Project[]; all?: boolean}) {
  const {items, fold, projectLabel} = useProjects(), {here, theirs, isNext, pile, backlog, isMe} = useDesk(), {only} = useView(), {tab} = place, mine = !place.person || isMe(place.person);
  const there = tab === 'backlog' ? fold(items.filter(i => backlog(i) && here(i))) :
    items.filter(i => here(i) && (tab === 'documents' ? paper(i) && !archived(i) : tab === 'history' ? completed(i) || talk(i).some(recent) : waiting(i) || working(i) || isNext(i)));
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
  const {projects, product, groupFor, workspace, workspaceLabel} = useProjects(), {amend} = useShelf(), links = useLinks(), writable = useWritable(p), {guidance, load} = useGuidance(p);
  const {managing, manage, back} = useManaging();
  const group = groupFor(p.group), ruled = groupFor(ruling(p) ?? undefined), shared = Object.keys(ruled?.rules ?? {}).length, usedBy = projects.filter(o => o.scope === p.scope && o.related?.includes(p.id));
  // Entries of a team project are read apart from the page's data, so they are read again once a change is saved.
  const save = (said: Parameters<typeof amend>[1], raw?: string) => amend(p, said, {raw, ...(p.scope && {guidance, load})});
  const rules: Record<string, Rule> = p.scope ? Object.fromEntries(guidance?.rules.map(({key, ...rule}) => [key, rule]) ?? []) : p.rules ?? {}, own = Object.keys(rules).length;
  const repos: Repository[] = [...(p.links ?? []).map(link => ({name: link.title, ...link})), ...(guidance?.repos ?? []).filter(r => !p.links?.some(link => link.title === r.repo)).map(r => ({name: r.repo, role: r.role, amp: r.amp}))];
  // When the trigger disappears the popover returns focus to an unrelated button. Go on from the plus instead.
  const adder = useRef<HTMLButtonElement>(null);
  const saveRepo: SaveRepository = async (change, raw) => {
    await save({repos: change}, raw);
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
    <Switches/>{place.tab === 'backlog' && product && <Parts product={product}/>}<AtWork/><Plans project={p}/>
    <Repositories list={repos} adder={adder} save={writable && guidance !== null ? saveRepo : undefined}/>
    {(hasRules || !!tied || guidance === null || !!guidance?.tasks.length) && <Part>
      {writable && !p.description && <Missing label="Say what this project is for" aria-expanded={false} onClick={() => manage('purpose')}/>}
      {writable && guidance !== null && !repos.length && <RepositoryCard list={repos} save={saveRepo} trigger={<Missing ref={adder} label="Add a repository"/>}/>}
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
  return lost ? null : <InBeside>{project ? place.tab === 'product' ? <OfProduct key={project.id} project={project}/> : <OfProject key={project.id} project={project}/> : group ? <OfGroup key={group.id} group={group}/> : place.tab === 'product' ? <OfProducts/> : <OfAll/>}</InBeside>;
}
