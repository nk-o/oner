// How the list on screen is narrowed, sorted and grouped, and the switches for it. The list and the sidebar read the same, so a switch works wherever it stands.
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowDownWideNarrow, SlidersHorizontal, X } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { Chip, Choices, Line, press, Sub } from './choose';
import { day, time, useDesk, byPriority } from './desk';
import { partOption, type Field } from './fields';
import { Glyph, Priority, Sign } from './glyphs';
import { typeNames, typeOf, type Type } from './list';
import { archived, completed, kept, place, placePath, useProjects, type RecordItem, type Comment } from './model';
import { Kind } from './rows';
import { Status } from './status';
import { navigate } from './store';

export const types = Object.keys(typeNames) as Type[];
export const groupings = ['project', 'type', 'plan', 'assignee', 'status', 'none', 'columns'] as const;
export type Grouping = typeof groupings[number] | 'part';
export const sorts: Record<string, (a: RecordItem, b: RecordItem) => number> = {priority: byPriority, newest: (a, b) => time(b.createdAt) - time(a.createdAt), oldest: (a, b) => time(a.createdAt) - time(b.createdAt)};

// What is picked holds for the list it was picked on; the order and the groups stay between visits.
type Look = {at: string; only: string; by: string; group: string};
let look: Look = {at: '', only: '', by: kept('sort') ?? '', group: kept('group') ?? ''};
const heard = new Set<() => void>();
const subscribe = (hear: () => void) => { heard.add(hear); return () => { heard.delete(hear); }; };
const put = (next: Partial<Look>) => { look = {...look, ...next}; for (const hear of heard) hear(); };
/** Whether the backlog stands in columns, known before its data. */
export const inColumns = () => place.tab === 'backlog' && look.group === 'columns';
const where = (at = place) => JSON.stringify([at.project, at.group, at.tab, !!at.archive, at.person, at.team]);

export function useView() {
  const {project} = useProjects(), now = useSyncExternalStore(subscribe, () => look);
  const key = project?.mapped ? 'group:' + project.id : '', group = key ? kept(key) : now.group;
  const grouping: Grouping = groupings.some(g => g === group) && !(project && group === 'project') ? group as Grouping : key ? project!.map ? 'part' : 'type' : project ? 'type' : 'project';
  // Columns show every type, each in its own.
  const only = now.at === where() && !(place.tab === 'backlog' && grouping === 'columns') ? now.only : '';
  return {only, by: Object.hasOwn(sorts, now.by) ? now.by : 'priority', grouping,
    /** Shows one kind, or everything again. The archive is a page of its own, so a pick there leads back to the list. */
    pick(key: string) { const list = {...place, archive: false}; put({at: where(list), only: key === only ? '' : key}); if (place.archive) navigate(placePath(list)); },
    setBy(by: string) { kept('sort', by); put({by}); }, setGrouping(group: string) { kept(key || 'group', group); put(key ? {} : {group}); }};
}

export const recent = (c: Comment) => Date.now() - time(c.createdAt) < 30 * day;
export type Happened = {at?: string; item: RecordItem; note?: Comment};
/** Finished work stays for good; talk only while it is news. `any`: what the list has for everyone, whoever is picked. */
function events(items: RecordItem[], {here, theirs}: ReturnType<typeof useDesk>) {
  const all = items.filter(here);
  return {filed: all.filter(i => archived(i) && theirs(i)), done: all.filter(i => completed(i) && theirs(i)).map((item): Happened => ({at: item.updatedAt, item})),
    talk: all.flatMap(item => item.comments.filter(c => theirs(item, c.author) && recent(c)).map((note): Happened => ({at: note.createdAt, item, note}))),
    any: {filed: all.some(archived), done: all.some(completed), talk: all.some(i => i.comments.some(recent))}};
}

const Events = createContext<ReturnType<typeof events>>(null!);
export const useEvents = () => useContext(Events);
export function EventsProvider({children}: {children: ReactNode}) {
  const {items} = useProjects(), desk = useDesk();
  const value = useMemo(() => events(items, desk), [items, place.project, place.group, place.person, place.team]);
  return <Events.Provider value={value}>{children}</Events.Provider>;
}

/** A subtask stands under what it is about, not inside a main task about something else. */
export function useApart() {
  const {product, part, fold} = useProjects(), {grouping} = useView();
  return (list: RecordItem[]) => [...Map.groupBy(list, i => part ? part.own.includes(i) : grouping === 'part' && product?.parts(i)[0]?.path[0]).values()].flatMap(fold);
}

type Kindred = {key: string; label: string; icon: (size: number) => ReactNode; count: number};
/** What the list can be narrowed to. The same kinds stand there for everyone and for one person, who may have none of some. */
export function useKinds(): Kindred[] {
  const {items} = useProjects(), {matching, backlog, here} = useDesk(), {grouping, only} = useView(), {done, talk, any} = useEvents(), apart = useApart();
  // Keep the selected switch available to clear even after the last matching record leaves.
  if (place.tab === 'history') return [...(any.done || only === 'done' ? [{key: 'done', label: 'Finished', icon: () => <Status value="Done"/>, count: done.length}] : []), ...(any.talk || only === 'talk' ? [{key: 'talk', label: 'Comments', icon: (size: number) => <Glyph name="comment" size={size}/>, count: talk.length}] : [])];
  if (place.tab !== 'backlog' || grouping === 'columns') return [];
  const there = new Set(apart(items.filter(i => backlog(i) && here(i))).map(typeOf)), counts = Map.groupBy(apart(matching(backlog)), typeOf);
  return types.filter(t => there.has(t) || t === only).map(t => ({key: t, label: typeNames[t], icon: size => <Kind kind={t} size={size}/>, count: counts.get(t)?.length ?? 0}));
}

/** The order of the backlog, as the same lists every value is picked from. */
export function useOrder(): Field[] {
  const {project} = useProjects(), {by, setBy, grouping, setGrouping} = useView();
  const field = (key: string, label: string, value: string, icon: ReactNode, set: (value: string) => void, groups: [string, string, ReactNode][][]): Field =>
    ({key, label, value, icon, set, empty: label, text: groups.flat().find(([name]) => name === value)![1], groups: groups.map(options => options.map(([value, label, icon]) => ({value, label, icon})))});
  return [field('sort', 'Sort by', by, <ArrowDownWideNarrow size={17} strokeWidth={1.8}/>, setBy, [[['priority', 'Priority', <Priority value="High"/>], ['newest', 'Newest', <Glyph name="down"/>], ['oldest', 'Oldest', <Glyph name="up"/>]]]),
    field('group', 'Group by', grouping, <Glyph name="groups"/>, setGrouping, [[...(project?.mapped ? [['part', 'Part', <Sign/>] as [string, string, ReactNode]] : project ? [] : [['project', 'Project', <Glyph name="folder"/>] as [string, string, ReactNode]]), ['type', 'Type', <Glyph name="kind"/>], ['plan', 'Plan', <Glyph name="plan"/>], ['assignee', 'Assignee', <Glyph name="person"/>], ['status', 'Status', <Status value="To do"/>]],
      [['none', 'One list', <Glyph name="group"/>], ['columns', 'Columns by type', <Glyph name="columns"/>]]])];
}

/** The switches in the sidebar: every kind by its name, then the order. */
export function Switches() {
  const {items} = useProjects(), kinds = useKinds(), order = useOrder(), {only, pick} = useView(), {filed, any} = useEvents(), {backlog, here} = useDesk();
  const sorted = place.tab === 'backlog' && items.some(i => backlog(i) && here(i)), archive = place.tab === 'history' && (any.filed || place.archive);
  const row = (key: string, label: string, icon: ReactNode, count: number, on: boolean, run: () => void) => <button key={key} type="button" className="o-line-fact" aria-pressed={on} aria-label={label + ', ' + count} disabled={!count && !on} onClick={run}>{icon}<span>{label}</span>{on ? <X size={15}/> : <small>{count}</small>}</button>;
  if (kinds.length < 2 && !only && !sorted && !archive) return null;
  return <section><div className="o-box" role="group" aria-label="Show" data-picked={only || place.archive || undefined}>
    {(kinds.length > 1 || !!only) && kinds.map(({key, label, icon, count}) => row(key, label, icon(20), count, only === key, () => pick(key)))}
    {/* The archive is not a part of the list above it, but another one. */}
    {archive && kinds.length > 1 && <hr/>}
    {archive && row('archive', 'Archive', <Glyph name="archive" size={20}/>, filed.length, !!place.archive, () => navigate(placePath({...place, archive: !place.archive})))}
    {sorted && kinds.length > 1 && <hr/>}
    {sorted && order.map(field => <Chip key={field.key} field={field} named/>)}</div></section>;
}

/** The same above the list, while there is no sidebar: the kinds as signs, the order behind one button. */
export function Above({start}: {start?: ReactNode}) {
  const {product, part} = useProjects();
  const {only, pick} = useView(), kinds = useKinds().filter(k => k.count || k.key === only), order = useOrder(), {pile, backlog} = useDesk(), sorted = place.tab === 'backlog' && (!!product || !!pile(backlog).length);
  if (kinds.length < 2 && !only && !sorted && !start) return null;
  return <div className="o-types">{start ?? <div role="group" aria-label="Show">{kinds.map(({key, label, icon, count}) => <button key={key} type="button" aria-pressed={only === key} aria-label={label + ', ' + count} onClick={() => pick(key)}>
      {icon(22)}{only === key && <span>{label}</span>}<small>{count}</small></button>)}</div>}
    {sorted && <Menu.Root modal={false}><Menu.Trigger className="o-view" aria-label={'Sort and group: ' + order[0].text}><SlidersHorizontal size={16}/>{order[0].text}</Menu.Trigger>
      <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu" onKeyDown={press}>
        {order.map((field, at) => <div key={field.key} role="presentation">{at > 0 && <Line/>}<p>{field.label}</p><Choices field={field} query=""/></div>)}
        {product && <><Line/><Sub field={{key: 'filter', label: 'Part', value: place.part ?? '', text: part?.name ?? (place.part ? 'No part' : 'All'), empty: 'Part', icon: <Sign part={part}/>, find: product.all.length > 8,
          groups: [[{value: '', label: 'All parts'}, ...(product.loose.length ? [{value: 'none', label: 'No part'}] : [])], product.all.map(partOption)], set: part => navigate(placePath({...place, part}))}}/></>}
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>}</div>;
}
