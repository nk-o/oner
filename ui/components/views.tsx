// The four lists of one project or of all of them, and the unsorted pile dealt one card at a time.
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, Check, ChevronDown, SlidersHorizontal, X } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { priorityLevel, priorityRank } from '../project-model.mjs';
import { overlaid } from './controls';
import { age, byPriority, day, lastVisit, open, paper, time, useDesk, waiting, working } from './desk';
import { Art, Asked, Fold, Live, Place, Row, Section, typeNames, typeOf, type Type } from './list';
import { archived, clean, completed, kept, place, placePath, recordKey, recordPath, tabs, useProjects, type RecordItem, type Tab } from './model';
import { Agent, Initial, Kind, Mark } from './rows';
import { Status } from './status';
import { Toast } from './dock';

const since = Date.now() - lastVisit < 7 * day ? new Date(lastVisit).toLocaleDateString('en', {weekday: 'long'}) : new Date(lastVisit).toLocaleDateString('en', {month: 'long', day: 'numeric'});

// A page answers a click with the part in sight; what lies below it follows in the next frames.
const useBelow = () => useDeferredValue(true, false);

function Calm({title, text}: {title: string; text?: string}) {
  return <div className="o-calm"><h2>{title}</h2>{text && <p>{text}</p>}</div>;
}

function Waiting({list, home}: {list: RecordItem[]; home: boolean}) {
  // Undefined means nobody has chosen yet, so the first question lies open; an answer opens the next one.
  const [chosen, choose] = useState<string | null>();
  const asked = list.filter(i => i.question), id = (i?: RecordItem) => i && recordKey(i);
  const at = chosen === null || asked.some(i => id(i) === chosen) ? chosen : id(asked[0]);
  return <Section title="Waiting on you" count={list.length}><Fold items={list} shown={5}>{i => i.question ?
    <Asked key={id(i)} item={i} home={home} shown={id(i) === at} show={on => choose(on ? id(i)! : null)}/> :
    <Row key={id(i)} item={i} home={home} end={<small>{i.status}</small>}/>}</Fold></Section>;
}

function Today() {
  const {items, project} = useProjects();
  const {here, theirs, next, pile, backlog, isMe} = useDesk();
  const home = !project, mine = !!place.person && isMe(place.person);
  const shown = items.filter(here);
  const rank = (i: RecordItem) => i.question ? 0 : i.status === 'Needs decision' ? 1 : 2;
  // What waits on a person waits on the one reading, whoever it is assigned to.
  const asks = place.person && !mine ? [] : shown.filter(waiting).sort((a, b) => rank(a) - rank(b) || time(b.updatedAt) - time(a.updatedAt));
  const live = shown.filter(i => working(i) && theirs(i)).sort((a, b) => Number(!!b.working) - Number(!!a.working) || time(b.updatedAt) - time(a.updatedAt));
  const queue = next.filter(i => here(i) && theirs(i));
  const done = shown.filter(i => i.status === 'Done' && theirs(i) && time(i.updatedAt) > lastVisit);
  const quiet = !asks.length && !live.length && !queue.length;
  const ideas = quiet ? pile(backlog).sort(byPriority).slice(0, 4) : [];
  return <>
    {!!asks.length && <Waiting list={asks} home={home}/>}
    {!!live.length && <Section title="In progress" count={live.length}><Fold items={live} shown={4}>{i => <Row key={recordKey(i)} item={i} home={home} end={<Live item={i}/>}/>}</Fold></Section>}
    {!!queue.length && <Section title="Next" count={queue.length}>{queue.map(i => <Row key={recordKey(i)} item={i} home={home} order/>)}</Section>}
    {quiet && <Calm title={place.person && !mine ? place.person + ' has nothing on the list' : 'Nothing is waiting on you'}
      text={ideas.length ? 'Pick what to do next.' : 'Add a task below.'}/>}
    {!!ideas.length && <Section title="From the backlog">{ideas.map(i => <Row key={recordKey(i)} item={i} home={home}/>)}</Section>}
    {!!done.length && <a className="o-more" href={placePath({...place, tab: 'history'})}>{done.length} finished since {since}<ArrowRight size={14}/></a>}
  </>;
}

const groupings = {project: 'By project', type: 'By type', plan: 'By plan', assignee: 'By assignee', executor: 'By executor', status: 'By status', none: 'One list', columns: 'Columns by type'};
type Grouping = keyof typeof groupings;
const sorts: Record<string, [string, (a: RecordItem, b: RecordItem) => number]> = {priority: ['Priority', byPriority],
  newest: ['Newest', (a, b) => time(b.createdAt) - time(a.createdAt)], oldest: ['Oldest', (a, b) => time(a.createdAt) - time(b.createdAt)]};
const types = Object.keys(typeNames) as Type[];

export function useGrouping() {
  const {project} = useProjects();
  const [picked, set] = useState(kept('group') ?? '');
  const grouping: Grouping = Object.hasOwn(groupings, picked) && !(project && picked === 'project') ? picked as Grouping : project ? 'type' : 'project';
  return {grouping, setGrouping: (next: string) => { kept('group', next); set(next); }};
}

export function Backlog({grouping, setGrouping}: ReturnType<typeof useGrouping>) {
  const {project, projectFor, projectLabel} = useProjects();
  const {pile, backlog, unsorted, sort} = useDesk();
  const [type, setType] = useState<Type | ''>('');
  const [picked, setBy] = useState(kept('sort') ?? '');
  const by = Object.hasOwn(sorts, picked) ? picked : 'priority';
  const [limit, setLimit] = useState(60);
  const columns = grouping === 'columns', below = useBelow();
  const all = pile(backlog), fresh = pile(unsorted);
  const counts = Map.groupBy(all, typeOf);
  const items = all.filter(i => columns || !type || typeOf(i) === type).sort(sorts[by][1]);
  const key = (i: RecordItem) => grouping === 'project' ? i.project : grouping === 'plan' ? i.plan || i.groupTitle || '' : grouping === 'assignee' ? i.assignee ?? '' : grouping === 'executor' ? i.executor ?? '' :
    grouping === 'status' ? i.status : grouping === 'none' ? '' : typeOf(i);
  const groups = [...Map.groupBy(items, key)].sort(([a, first], [b, second]) => grouping === 'project' ? second.length - first.length :
    grouping === 'type' || columns ? types.indexOf(a as Type) - types.indexOf(b as Type) : Number(!a) - Number(!b));
  // The end of a row says what the order rests on, and a status that is not simply waiting its turn; a column has room for one.
  const end = (i: RecordItem) => <small>{[!['Backlog', 'To do'].includes(i.status) && grouping !== 'status' && i.status,
    by === 'priority' ? priorityRank(i) <= 2 && priorityLevel(i.priority) : age(i.createdAt)].filter(Boolean).slice(columns ? -1 : 0).join(' · ')}</small>;
  const home = !project && grouping !== 'project';
  const title = (name: string) => grouping === 'project' ? <a href={placePath({...place, project: name})}><Mark id={name}/>{projectFor(name) ? projectLabel(projectFor(name)!) : 'Unavailable project'}</a> :
    grouping === 'type' || columns ? typeNames[name as Type] : name || {plan: 'No plan', assignee: 'Nobody', executor: 'No executor', status: 'No status'}[grouping as string];
  const radio = (label: string, value: string, set: (value: string) => void, options: [string, string][]) => <><p>{label}</p>
    <Menu.RadioGroup value={value} onValueChange={set}>{options.map(([key, name]) => <Menu.RadioItem key={key} value={key} className="option">{name}
      <Menu.RadioItemIndicator className="check"><Check size={15}/></Menu.RadioItemIndicator></Menu.RadioItem>)}</Menu.RadioGroup></>;
  const pileUp = !type && !!fresh.length && <button type="button" className="o-fresh" onClick={() => sort(true)}>
    <span className="o-pile">{fresh.slice(0, 4).map(i => <Kind key={recordKey(i)} kind={i.kind} size={22}/>)}</span>
    <span><b>{fresh.length} new to sort</b></span><ArrowRight size={17}/></button>;
  return <>
    {!!all.length && <div className="o-types">
      {/* Columns by type already carry the icons and counts the filter would repeat. */}
      {columns ? pileUp || <span/> : <div role="group" aria-label="Type">{types.filter(t => counts.has(t)).map(t => <button key={t} type="button" aria-pressed={type === t}
        aria-label={typeNames[t] + ', ' + counts.get(t)!.length} onClick={() => setType(type === t ? '' : t)}>
        <Kind kind={t} size={22}/>{type === t && <span>{typeNames[t]}</span>}<small>{counts.get(t)!.length}</small></button>)}</div>}
      <Menu.Root modal={false}><Menu.Trigger className="o-view" aria-label={'Sort and group: ' + sorts[by][0]}><SlidersHorizontal size={16}/>{sorts[by][0]}</Menu.Trigger>
        <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu">
          {radio('Sort', by, next => { kept('sort', next); setBy(next); }, Object.entries(sorts).map(([key, [name]]) => [key, name]))}<Menu.Separator className="o-line"/>
          {radio('Group', grouping, setGrouping, Object.entries(groupings).filter(([key]) => !project || key !== 'project'))}
        </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>
    </div>}
    {!columns && pileUp}
    {grouping === 'none' ? <section className="o-section">{items.slice(0, limit).map(i => <Row key={recordKey(i)} item={i} home={home} end={end(i)}/>)}
      {items.length > limit && <button type="button" className="o-more" onClick={() => setLimit(limit + 100)}>{items.length - limit} more<ChevronDown size={14}/></button>}</section> :
      <div className="o-groups">{(columns || below ? groups : groups.slice(0, 8)).map(([name, list]) => <Section key={name} count={list.length} title={title(name)}>
        <Fold items={list} shown={grouping === 'project' ? 5 : columns ? 12 : 8}>{i => <Row key={recordKey(i)} item={i} home={home} end={end(i)}/>}</Fold></Section>)}</div>}
    {!all.length && <Calm title={place.person ? 'Nothing in the backlog for ' + place.person : 'The backlog is empty'} text={place.person ? undefined : 'Add a task below.'}/>}
  </>;
}

const projectTitle = (id: string, name: string) => <a href={placePath({...place, project: id})}><Mark id={id}/>{name}</a>;

function Documents() {
  const below = useBelow();
  const {project, items, projectFor} = useProjects();
  const {here, theirs} = useDesk();
  const papers = items.filter(i => paper(i) && !archived(i) && here(i) && (!place.person || theirs(i) || i.creator === place.person));
  const groups = [...Map.groupBy(papers, i => project ? i.groupTitle ?? '' : i.project)].sort(([a], [b]) => Number(!a) - Number(!b));
  if (!papers.length) return <Calm title="No documents yet" text="Add one below."/>;
  return (below ? groups : groups.slice(0, 8)).map(([key, list]) => <Section key={key} count={list.length} title={project ? key || 'Documents' : projectTitle(key, projectFor(key)?.name ?? 'Unavailable project')}>
    <Fold items={list} shown={project ? 30 : 5}>{i => <Row key={recordKey(i)} item={i} plain end={<small title="Last changed">{age(i.updatedAt)}</small>}/>}</Fold></Section>);
}

function History() {
  const {items, project} = useProjects();
  const {here, theirs} = useDesk();
  const [limit, setLimit] = useState(80), below = useBelow();
  const mine = items.filter(here), filed = mine.filter(i => archived(i) && theirs(i));
  const link = filed.length > 0 || place.archive ? <a className="o-more" href={placePath({...place, archive: !place.archive})}>
    {place.archive ? <><ArrowLeft size={14}/>Back to history</> : <>Archive<small>{filed.length}</small><ArrowRight size={14}/></>}</a> : null;
  if (place.archive) return <>{filed.length ? <Section title="Archive" count={filed.length}>{filed.slice(0, limit).map(i =>
    <Row key={recordKey(i)} item={i} plain home={!project} end={<Status value={i.status} standalone/>}/>)}
    {filed.length > limit && <button type="button" className="o-more" onClick={() => setLimit(limit + 100)}>{filed.length - limit} more<ChevronDown size={14}/></button>}</Section> :
    <Calm title="No archived records"/>}{link}</>;
  const events = [
    ...mine.filter(i => completed(i) && theirs(i)).map(item => ({at: item.updatedAt, item, note: undefined})),
    // Finished work stays for good; talk only while it is news.
    ...mine.flatMap(item => item.comments.filter(c => (!place.person || c.author === place.person) && Date.now() - time(c.createdAt) < 30 * day).map(note => ({at: note.createdAt, item, note}))),
  ].sort((a, b) => time(b.at) - time(a.at));
  const today = new Date().toDateString(), yesterday = new Date(Date.now() - day).toDateString();
  const label = (at?: string) => {
    const date = new Date(time(at));
    return date.toDateString() === today ? 'Today' : date.toDateString() === yesterday ? 'Yesterday' : date.toLocaleDateString('en', date.getFullYear() === new Date().getFullYear() ? {weekday: 'long', month: 'long', day: 'numeric'} : {month: 'long', day: 'numeric', year: 'numeric'});
  };
  return <>{[...Map.groupBy(events.slice(0, below ? limit : 30), e => label(e.at))].map(([name, list]) => <Section key={name} title={name}>{list.map(({item, note}, i) => note ?
    <div key={i} className="o-row o-said"><span className="o-pick" title={[note.author, note.executor ?? note.client].filter(Boolean).join(' · ')}>
      {note.client ? <span className="o-face"><Agent name={note.executor ?? note.client} size={16} labeled/></span> : <Initial name={note.author} scope={item.scope}/>}</span>
      <a href={recordPath(item) + '#discussion'}><span>{item.title}</span><p>{clean(note.body)}</p></a><span className="o-end">{!project && <Place item={item}/>}</span></div> :
    <Row key={i} item={item} plain home={!project} end={<Status value={item.status} standalone/>}/>)}</Section>)}
    {events.length > limit && <button type="button" className="o-more" onClick={() => setLimit(limit + 100)}>{events.length - limit} more<ChevronDown size={14}/></button>}
    {!events.length && <Calm title="Nothing happened here lately"/>}{link}</>;
}

export function View(grouping: ReturnType<typeof useGrouping>) {
  const {group, projects} = useProjects();
  if (group && !projects.some(p => p.group === group.id)) return <Calm title="No projects in this group yet" text="Drag one to it in the list, or move one from its menu."/>;
  return place.tab === 'today' ? <Today/> : place.tab === 'backlog' ? <Backlog {...grouping}/> : place.tab === 'documents' ? <Documents/> : <History/>;
}

export function Tabs() {
  return <nav className="o-tabs" aria-label="Views">{(Object.keys(tabs) as Tab[]).map(tab =>
    <a key={tab} href={placePath({...place, tab, archive: false})} aria-current={place.tab === tab ? 'page' : undefined}>{tabs[tab]}</a>)}</nav>;
}

export function Sorter() {
  const {projectFor, projectLabel, subtasks} = useProjects();
  const {pile, unsorted, sort, patch, family, toNext, canEdit} = useDesk();
  const [skipped, setSkipped] = useState<string[]>([]);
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
  return <div className="o-sorter" role="region" aria-label="Sort new tasks">
    <button type="button" className="o-round" autoFocus aria-label="Stop sorting" onClick={() => sort(false)}><X size={18}/></button>
    {item ? <div className="o-deal" key={recordKey(item)}>
      <div className="o-line-up"><Art item={item} size={72}/>{cards.slice(1, 6).map((i, n) => <span key={recordKey(i)} style={{opacity: .5 - n * .09}}><Kind kind={i.kind} size={30}/></span>)}<small>{cards.length} left</small></div>
      <h1>{item.title}</h1><p><Mark id={item.project}/>{project && projectLabel(project)}{item.createdAt && <span>Added {age(item.createdAt)} ago</span>}</p>
      {!!inside.length && <ul>{inside.slice(0, 3).map(i => <li key={recordKey(i)}>{i.title}</li>)}{inside.length > 3 && <li>and {inside.length - 3} more inside</li>}</ul>}
      <div className="o-deal-acts"><button type="button" onClick={drop}>Drop<kbd><ArrowLeft size={13}/></kbd></button><button type="button" onClick={keep}>Keep<kbd><ArrowDown size={13}/></kbd></button>
        <button type="button" onClick={() => void toNext([item])}>Do next<kbd><ArrowRight size={13}/></kbd></button></div>
      <div className="o-deal-more"><button type="button" onClick={() => setSkipped([...skipped, recordKey(item)])}>Skip</button><a href={recordPath(item)} onClick={() => sort(false)}>Open</a>
        {old.length > 1 && <button type="button" onClick={() => void patch(family(old), {status: 'Canceled'}, old.length + ' dropped')}>Drop all {old.length} older than two years in {project?.name}</button>}</div>
    </div> : <div className="o-calm"><h1>Everything is sorted</h1><button type="button" className="o-chip" onClick={() => sort(false)}>Back to the backlog</button></div>}<Toast/></div>;
}
