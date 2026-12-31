// The four lists of one project or of all of them, and the unsorted pile dealt one card at a time.
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { ArrowDown, ArrowLeft, ArrowRight, ChevronDown, X } from 'lucide-react';
import { priorityLevel, priorityRank } from '../project-model.mjs';
import { overlaid, Tip } from './controls';
import { Sign } from './glyphs';
import { ProductView } from './product';
import { Products, ProductsGrowth } from './products';
import { age, byPriority, day, idle, lastVisit, open, time, useDesk, waiting, working } from './desk';
import { Documents } from './documents';
import { Asked, Calm, Fold, Live, Place, Row, Section, typeNames, typeOf, useBelow, type Type } from './list';
import { clean, opened, place, placePath, recordKey, recordPath, tabName, tabs, useProjects, type Pending, type RecordItem, type Tab } from './model';
import { pathName } from './parts';
import { confirmText, Review, settledText } from './review';
import { Art, Agent, Initial, Kind, Mark } from './rows';
import { Status } from './status';
import { Phone, Sheet, useSheet, useSheetButton } from './sheet';
import { Toast } from './dock';
import { Above, sorts, types, useApart, useEvents, useView } from './view';

const since = Date.now() - lastVisit < 7 * day ? new Date(lastVisit).toLocaleDateString('en', {weekday: 'long'}) : new Date(lastVisit).toLocaleDateString('en', {month: 'long', day: 'numeric'});

type Proposals = {changes: Pending[]; review: (project: string) => void};

function Waiting({list, home, changes, review}: {list: RecordItem[]; home: boolean} & Proposals) {
  // Undefined means nobody has chosen yet, so the first question lies open; an answer opens the next one.
  const [chosen, choose] = useState<string | null>();
  const asked = list.filter(i => i.question), id = (i?: RecordItem) => i && recordKey(i);
  const at = chosen === null || asked.some(i => id(i) === chosen) ? chosen : id(asked[0]);
  const {projectFor, projectLabel} = useProjects(), groups = Map.groupBy(changes, p => p.project), button = useSheetButton();
  return <Section title="Waiting on you" count={list.length + groups.size}><Fold items={list} shown={5}>{i => i.question ?
    <Asked key={id(i)} item={i} home={home} shown={id(i) === at} show={on => choose(on ? id(i)! : null)}/> :
    <Row key={id(i)} item={i} home={home} end={<small>{i.status}</small>}/>}</Fold>
    {[...groups].map(([id,group]) => <button key={id} type="button" className="o-row o-confirm" {...button} onClick={() => review(id)}>
      <Agent name={group[0].executor} size={20}/><span>{confirmText(group.length)} in {projectLabel(projectFor(id)!)}</span><ArrowRight size={16}/></button>)}</Section>;
}

function Today({changes, review, settled, look}: Proposals & {settled: number; look: () => void}) {
  const {items, project} = useProjects();
  const {here, theirs, next, pile, backlog, isMe} = useDesk();
  const button = useSheetButton(), home = !project, mine = !!place.person && isMe(place.person);
  const shown = items.filter(here);
  const rank = (i: RecordItem) => i.question ? 0 : i.status === 'Needs decision' ? 1 : 2;
  // What waits on a person waits on the one reading, whoever it is assigned to.
  const asks = place.person && !mine ? [] : shown.filter(i => waiting(i) && theirs(i, place.person)).sort((a, b) => rank(a) - rank(b) || time(b.updatedAt) - time(a.updatedAt));
  const live = shown.filter(i => working(i) && theirs(i)).sort((a, b) => Number(!!b.working) - Number(!!a.working) || time(b.updatedAt) - time(a.updatedAt));
  const queue = next.filter(i => here(i) && theirs(i));
  const done = shown.filter(i => i.status === 'Done' && theirs(i) && time(i.updatedAt) > lastVisit);
  const quiet = !asks.length && !changes.length && !live.length && !queue.length;
  const ideas = quiet ? pile(backlog).sort(byPriority).slice(0, 4) : [];
  return <>
    {(!!asks.length || !!changes.length) && <Waiting list={asks} home={home} changes={changes} review={review}/>}
    {!!live.length && <Section title="In progress" count={live.length}><Fold items={live} shown={4}>{i => <Row key={recordKey(i)} item={i} home={home} end={<Live item={i}/>}/>}</Fold></Section>}
    {!!queue.length && <Section title="Next" count={queue.length}>{queue.map(i => <Row key={recordKey(i)} item={i} home={home} order/>)}</Section>}
    {quiet && <Calm title={place.person && !mine ? place.person + ' has nothing on the list' : 'Nothing is waiting on you'}
      text={ideas.length ? 'Pick what to do next.' : 'Add a task below.'}/>}
    {!!ideas.length && <Section title="From the backlog">{ideas.map(i => <Row key={recordKey(i)} item={i} home={home}/>)}</Section>}
    {!!settled && <button type="button" className="o-more o-settled" {...button} onClick={look}>{settledText(settled)}<ArrowRight size={14}/></button>}
    {!!done.length && <a className="o-more" href={placePath({...place, tab: 'history'})}>{done.length} finished since {since}<ArrowRight size={14}/></a>}
  </>;
}

// The part the backlog showed last. For another one the page comes anew, without what was pressed there, and the keyboard goes on from the chip that names the part, or from where a part is picked.
let narrowed: string | undefined;

/** `aside`: the switches stand in the sidebar, so the list goes without its own. */
function Backlog({aside, changes, review}: {aside: boolean} & Proposals) {
  const {project, projectFor, projectLabel, product, part} = useProjects(), apart = useApart();
  const {matching, pile, backlog, unsorted, sort, chosen, choose} = useDesk();
  const {only: type, by, grouping, pick} = useView();
  const [limit, setLimit] = useState(60);
  const columns = grouping === 'columns', below = useBelow();
  const parts = product?.parts, all = apart(matching(backlog)), fresh = pile(unsorted);
  const shown = all.filter(i => !type || typeOf(i) === type).sort(sorts[by]);
  const items = part ? shown.filter(i => part.own.includes(i)) : shown, touched = part && shown.filter(i => part.touched.includes(i));
  useLayoutEffect(() => {
    const was = narrowed;
    narrowed = place.part ?? '';
    if (was !== undefined && was !== narrowed && document.activeElement === document.body) (document.querySelector<HTMLElement>('.o-unpart') ?? document.querySelector<HTMLElement>('.o-view'))?.focus({preventScroll: true});
  }, []);
  // The menu, the keyboard and the actions for picked rows must all leave out what the filter hides.
  useLayoutEffect(() => {
    if (!type && !place.part || !chosen.size) return;
    const left = new Set(shown.map(recordKey)), hidden = [...chosen].filter(id => !left.has(id));
    if (hidden.length) choose(hidden, false);
  });
  const order = new Map(product?.all.map((p,n) => [p.id,n]));
  const key = (i: RecordItem) => grouping === 'part' ? (part ?? parts?.(i)[0]?.path[0])?.id ?? '' : grouping === 'project' ? i.project : grouping === 'plan' ? i.plan || i.groupTitle || '' : grouping === 'assignee' ? i.assignee ?? '' :
    grouping === 'status' ? i.status : grouping === 'none' ? '' : typeOf(i);
  const groups = [...Map.groupBy(items, key)].sort(([a, first], [b, second]) => grouping === 'project' ? second.length - first.length :
    grouping === 'part' ? (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) :
    grouping === 'type' || columns ? types.indexOf(a as Type) - types.indexOf(b as Type) : Number(!a) - Number(!b));
  // The end of a row says what the order rests on, and a status that is not simply waiting its turn; a column has room for one.
  const end = (i: RecordItem) => <small>{[!idle(i) && grouping !== 'status' && i.status, by === 'priority' ? priorityRank(i) <= 2 && priorityLevel(i.priority) : age(i.createdAt)].filter(Boolean).slice(columns ? -1 : 0).join(' · ')}</small>;
  const row = (i: RecordItem, home?: boolean) => {
    const other = columns ? [] : parts?.(i).slice(1) ?? [];
    return <Row key={recordKey(i)} item={i} home={home} end={end(i)} signs={!!other.length && <span className="o-touches">{other.slice(0,4).map(p => <Tip key={p.id} label={pathName(p)!}><span role="img" aria-label={p.name}><Sign part={p} size={15}/></span></Tip>)}{other.length > 4 && '+' + (other.length - 4)}</span>}/>;
  };
  const home = !project && grouping !== 'project';
  const title = (name: string) => grouping === 'project' ? <a href={placePath({...place, project: name})}><Mark id={name}/>{projectFor(name) ? projectLabel(projectFor(name)!) : 'Unavailable project'}</a> :
    grouping === 'part' ? <a href={placePath({...place, part: name || 'none'})}><Sign part={product?.byId.get(name)}/>{product?.byId.get(name)?.name ?? 'No part'}</a> :
    grouping === 'type' || columns ? typeNames[name as Type] : name || {plan: 'No plan', assignee: 'Nobody', status: 'No status'}[grouping as string];
  const button = useSheetButton();
  const toSort = !type && !!fresh.length && <button type="button" className="o-fresh" {...button} onClick={() => sort(true)}>
    <span className="o-pile">{fresh.slice(0, 4).map(i => <Kind key={recordKey(i)} kind={i.kind} size={22}/>)}</span>
    <span><b>{fresh.length} new to sort</b></span><ArrowRight size={17}/></button>;
  const pileUp = changes.length ? <div className="o-piles">{toSort}<button type="button" className="o-fresh o-confirm" {...button} onClick={() => review('*')}>
    <Agent name={changes[0].executor} size={20}/><span><b>{confirmText(changes.length)}</b></span><ArrowRight size={17}/></button></div> : toSort;
  return <>
    <Aside on={aside}><Above start={columns ? pileUp || <span/> : undefined}/></Aside>
    {product && place.part && !aside && <a className="o-chip o-unpart" href={placePath({...place, part: undefined})}><Sign part={part}/>{part?.name ?? 'No part'}<X size={14}/></a>}
    {(!columns || aside) && pileUp}
    {grouping === 'none' ? <section className="o-section">{items.slice(0, limit).map(i => row(i, home))}
      {items.length > limit && <button type="button" className="o-more" onClick={() => setLimit(limit + 100)}>{items.length - limit} more<ChevronDown size={14}/></button>}</section> :
      <div className="o-groups">{(columns || below ? groups : groups.slice(0, 8)).map(([name, list]) => <Section key={name} count={list.length} title={title(name)}>
        <Fold items={list} shown={grouping === 'project' ? 5 : columns ? 12 : 8}>{i => row(i, home)}</Fold></Section>)}</div>}
    {!!touched?.length && <Section title={<span>Also touches {part!.name}</span>} count={touched.length}><Fold items={touched} shown={8}>{i => row(i)}</Fold></Section>}
    {!!all.length && !shown.length && <div className="o-calm"><h2>No {typeNames[type as Type].toLowerCase()} in the backlog{place.person && ' for ' + place.person}</h2>
      <button type="button" className="o-chip" onClick={() => pick(type)}>Show all types</button></div>}
    {!all.length && <Calm title={place.person ? 'Nothing in the backlog for ' + place.person : part ? 'No tasks in ' + part.name : place.part ? 'Every task is on the map' : 'The backlog is empty'} text={place.person || place.part && !part ? undefined : 'Add a task below.'}/>}
  </>;
}

function History({aside}: {aside: boolean}) {
  const {project} = useProjects(), {filed, done, talk} = useEvents(), {only} = useView();
  const [limit, setLimit] = useState(80), below = useBelow();
  const link = !aside && (filed.length > 0 || place.archive) ? <a className="o-more" href={placePath({...place, archive: !place.archive})}>
    {place.archive ? <><ArrowLeft size={14}/>Back to history</> : <>Archive<small>{filed.length}</small><ArrowRight size={14}/></>}</a> : null;
  if (place.archive) return <>{filed.length ? <Section title="Archive" count={filed.length}>{filed.slice(0, limit).map(i =>
    <Row key={recordKey(i)} item={i} plain home={!project} end={<Status value={i.status} standalone/>}/>)}
    {filed.length > limit && <button type="button" className="o-more" onClick={() => setLimit(limit + 100)}>{filed.length - limit} more<ChevronDown size={14}/></button>}</Section> :
    <Calm title="No archived records"/>}{link}</>;
  const events = [...(only === 'talk' ? [] : done), ...(only === 'done' ? [] : talk)].sort((a, b) => time(b.at) - time(a.at));
  const today = new Date().toDateString(), yesterday = new Date(Date.now() - day).toDateString();
  const label = (at?: string) => {
    const date = new Date(time(at));
    return date.toDateString() === today ? 'Today' : date.toDateString() === yesterday ? 'Yesterday' : date.toLocaleDateString('en', date.getFullYear() === new Date().getFullYear() ? {weekday: 'long', month: 'long', day: 'numeric'} : {month: 'long', day: 'numeric', year: 'numeric'});
  };
  return <><Aside on={aside}><Above/></Aside>{[...Map.groupBy(events.slice(0, below ? limit : 30), e => label(e.at))].map(([name, list]) => <Section key={name} title={name}>{list.map(({item, note}, i) => note ?
    <div key={i} className="o-row o-said"><span className="o-pick" title={[note.author, note.executor ?? note.client].filter(Boolean).join(' · ')}>
      {note.client ? <span className="o-face"><Agent name={note.executor ?? note.client} size={16} labeled/></span> : <Initial name={note.author} scope={item.scope}/>}</span>
      <a href={recordPath(item) + '#discussion'}><span>{item.title}</span><p>{clean(note.body)}</p></a><span className="o-end">{!project && <Place item={item}/>}</span></div> :
    <Row key={i} item={item} plain home={!project} end={<Status value={item.status} standalone/>}/>)}</Section>)}
    {events.length > limit && <button type="button" className="o-more" onClick={() => setLimit(limit + 100)}>{events.length - limit} more<ChevronDown size={14}/></button>}
    {!events.length && <Calm title="Nothing happened here lately"/>}{link}</>;
}

/** What gives its place to the sidebar goes as the sidebar comes, so the list glides rather than jumps. */
const Aside = ({on, children}: {on: boolean; children: ReactNode}) => <div className="o-aside" data-away={on || undefined} inert={on}><div>{children}</div></div>;

export function View({aside}: {aside: boolean}) {
  const {project, group, projects, pending, settled} = useProjects();
  const {here, decides, isMe, canEdit, writable} = useDesk(), [review, setReview] = useState<string>(), [looks, look] = useState(false);
  if (place.tab === 'product') return project ? <ProductView/> : place.view === 'growth' ? <ProductsGrowth/> : <Products/>;
  if (group && !projects.some(p => p.group === group.id)) return <Calm title="No projects in this group yet" text="Drag one to it in the list, or move one from its menu."/>;
  if (place.tab === 'documents') return <Documents/>;
  if (place.tab === 'history') return <History aside={aside}/>;
  const today = place.tab === 'today';
  const changes = pending.filter(p => here(p.item) && (today ? decides(p) && (!place.person || isMe(place.person)) : canEdit(p.item) && writable.some(project => project.id === p.project)));
  const own = today ? settled.filter(p => here(p.item) && decides(p) && (!place.person || isMe(place.person))) : [];
  return <>{today ? <Today changes={changes} review={setReview} settled={own.length} look={() => look(true)}/> : <Backlog aside={aside} changes={changes} review={setReview}/>}
    <Review open={!!review && !opened} changes={review === '*' ? changes : changes.filter(p => p.project === review)} close={() => setReview(undefined)}/>
    <Review open={looks && today && !opened} settled changes={own} close={() => look(false)}/></>;
}

export function Tabs() {
  const {project, group, products} = useProjects(), mapped = project ? project.mapped !== undefined : !group && !!products.length;
  return <nav className="o-tabs" aria-label="Views">{(Object.keys(tabs) as Tab[]).filter(tab => tab !== 'product' || mapped).map(tab =>
    <a key={tab} href={placePath({...place, tab, part: tab === place.tab ? place.part : undefined, archive: false})} aria-current={place.tab === tab ? 'page' : undefined}>{tabName(tab, project)}</a>)}</nav>;
}

function Deal() {
  const {projectFor, projectLabel, subtasks} = useProjects();
  const {pile, unsorted, sort, patch, family, toNext, canEdit} = useDesk();
  const [skipped, setSkipped] = useState<string[]>([]), phone = useContext(Phone);
  const name = (i: RecordItem) => projectFor(i.project)?.name ?? '';
  const cards = pile(unsorted).filter(i => canEdit(i) && !skipped.includes(recordKey(i))).sort((a, b) => name(a).localeCompare(name(b)) || time(b.createdAt) - time(a.createdAt));
  const item = cards[0], project = item && projectFor(item.project);
  const drop = () => void patch(family([item]), {status: 'Canceled'}, 'Dropped');
  const keep = () => void patch(family([item]).filter(i => i.bucket === 'review'), {bucket: 'work'}, 'Kept in the backlog');
  const run = useRef<Record<string, () => void>>({});
  run.current = {Escape: () => sort(false), ...(item && {ArrowLeft: drop, ArrowDown: keep, ArrowRight: () => void toNext([item])})};
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const act = run.current[event.key];
      if (!act || event.repeat || event.metaKey || event.ctrlKey || event.altKey || overlaid('.menu,.dialog') || (event.target as Element).closest?.('input,textarea')) return;
      event.preventDefault();
      event.stopPropagation();
      act();
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, []);
  const old = item ? cards.filter(i => i.project === item.project && i.createdAt && Date.now() - time(i.createdAt) > 2 * 365 * day) : [];
  const inside = item ? subtasks(item).filter(open) : [];
  const all = old.length > 1 && <button type="button" onClick={() => void patch(family(old), {status: 'Canceled'}, old.length + ' dropped')}>Drop all {old.length} older than two years in {project?.name}</button>;
  return <>
    <button type="button" className="o-round" aria-label="Stop sorting" onClick={() => sort(false)}><X size={18}/></button>
    {item ? <div className="o-deal" key={recordKey(item)}>
      <div className="o-line-up"><Art item={item} size={72}/>{cards.slice(1, 6).map((i, n) => <span key={recordKey(i)} style={{opacity: .5 - n * .09}}><Kind kind={i.kind} size={30}/></span>)}<small>{cards.length} left</small></div>
      <h1>{item.title}</h1><p><Mark id={item.project}/>{project && projectLabel(project)}{item.createdAt && <span>Added {age(item.createdAt)} ago</span>}</p>
      {!!inside.length && <ul>{inside.slice(0, 3).map(i => <li key={recordKey(i)}>{i.title}</li>)}{inside.length > 3 && <li>and {inside.length - 3} more inside</li>}</ul>}
      {/* In a sheet the answers stay at its foot, under the finger from task to task, so what only some tasks have comes above them. */}
      {phone && all && <div className="o-deal-more">{all}</div>}
      <div className="o-deal-foot"><div className="o-deal-acts"><button type="button" onClick={drop}>Drop<kbd><ArrowLeft size={13}/></kbd></button><button type="button" onClick={keep}>Keep<kbd><ArrowDown size={13}/></kbd></button>
        <button type="button" onClick={() => void toNext([item])}>Do next<kbd><ArrowRight size={13}/></kbd></button></div>
      <div className="o-deal-more"><button type="button" onClick={() => setSkipped([...skipped, recordKey(item)])}>Skip</button><a href={recordPath(item)} onClick={() => sort(false)}>Open</a>
        {!phone && all}</div></div>
    </div> : <div className="o-calm"><h1>Everything is sorted</h1><button type="button" className="o-chip" onClick={() => sort(false)}>Back to the backlog</button></div>}<Toast/></>;
}

export function Sorter() {
  const {sorting, sort} = useDesk(), label = 'Sort new tasks';
  // Once the last task is sorted, the button that opened the sorter is gone. Changes to confirm may stand there alone then.
  const back = () => document.querySelector<HTMLElement>('.o-fresh:not(.o-confirm)') ?? document.querySelector<HTMLElement>('.o-confirm') ?? document.querySelector<HTMLElement>('.o-tabs [aria-current]');
  if (useSheet(sorting)) return <Sheet label={label} open={sorting} setOpen={sort} finalFocus={back}><div className="o-sorter"><Deal/></div></Sheet>;
  return sorting && <Dialog.Root open><Dialog.Portal container={document.querySelector<HTMLElement>('.o-app')} className="absolute inset-0 z-10">
    <Dialog.Popup className="o-sorter" aria-label={label} finalFocus={back}><Deal/></Dialog.Popup></Dialog.Portal></Dialog.Root>;
}
