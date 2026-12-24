// The project list as the person keeps it: their own order, groups of projects, and what stays out of sight.
import { createContext, useContext, useRef, useState, type DragEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { ChevronRight, Ellipsis, Settings2 } from 'lucide-react';
import { Pop, Tip } from './controls';
import { day, isLive, open, time, useDesk, waiting, working } from './desk';
import { kept, placePath, useProjects, type Group, type Project, type Rank, type Rule, type Snapshot } from './model';
import { Mark, Portrait } from './rows';
import { change, post } from './store';

export type Entry = Project & {asks: number; live: boolean};
/** One place in the list: a project, or a group with the projects in it. */
export type Node = {id: string; scope?: string; name: string; list: Entry[]; group?: Group};
type Where = 'before' | 'after' | 'into';
type Order = Record<string, Rank | null>;
/** Projects change groups in `into`; `make` adds a group and `drop` deletes one, each with its projects staying. */
type Move = {order?: Order; into?: [project: string, group: string | null][]; make?: Group; drop?: string};

// The ranks that put `id` where it stands in `list`: one between its neighbours when they leave room for it,
// or new ones for the whole list, from `start` on.
function ranked(list: string[], id: string, order: Record<string, Rank>, start = 0, step = 1): Order {
  const others = list.filter(other => other !== id).map(other => Number(order[other])), at = list.indexOf(id);
  if (others.every((rank, i) => rank > (others[i - 1] ?? -Infinity))) {
    const low = others[at - 1] ?? -Infinity, high = others[at] ?? Infinity;
    const rank = low === -Infinity ? high === Infinity ? start + step : high - step : high === Infinity ? low + step : (low + high) / 2;
    if (low < rank && rank < high) return {[id]: rank};
  }
  return Object.fromEntries(list.map((other, i) => [other, start + (i + 1) * step]));
}

const scopeOf = (id: string) => /^team:([^:]+):/.exec(id)?.[1];
// A new group's id ends in the digits of the operation that makes it, so the page can show it before it is saved.
const operationOf = (group: string) => group.slice(-32).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
const moved = (data: Snapshot, {order, into = [], make, drop}: Move): Snapshot => {
  const groups = new Map(into);
  return {...data, order: Object.fromEntries(Object.entries({...data.order, ...order}).filter((entry): entry is [string, Rank] => entry[1] !== null)),
    groups: [...(data.groups ?? []).filter(g => g.id !== drop && g.id !== make?.id), ...(make ? [make] : [])],
    projects: data.projects.map(p => groups.has(p.id) ? {...p, group: groups.get(p.id) ?? undefined} : drop && p.group === drop ? {...p, group: undefined} : p)};
};

/** Whether the open settings of a group hold words that are not saved. */
export const unsaved = () => !!document.querySelector('.o-slip [data-dirty]');

function useShelfState() {
  const {items, projects, project, projectFor, workspace, next = [], groups = [], order = {}} = useProjects();
  const {show} = useDesk();
  const held = useRef<string[]>([]);
  const [settings, set] = useState<string>();
  const queued = new Set(next.map(n => (n.scope ?? '') + n.uuid));
  const byProject = Map.groupBy(items, i => i.project);
  const entries = projects.map(p => {
    const list = byProject.get(p.id) ?? [], current = list.filter(open);
    const asks = current.filter(waiting).length;
    const weight = (asks ? 4 : 0) + (current.some(working) ? 2 : 0) + (current.some(i => queued.has((i.scope ?? '') + i.uuid)) ? 1 : 0);
    return {...p, group: groups.find(g => g.id === p.group)?.id, asks, live: current.some(isLive), weight, at: Math.max(0, ...list.map(i => time(i.updatedAt)))};
  });
  const rank = (id: string) => typeof order[id] === 'number' ? order[id] : Infinity;
  const byPlace = (a: {id: string; name: string}, b: {id: string; name: string}) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name);
  const alone = entries.filter(p => !p.group);
  const nodes: Node[] = [...alone.map(p => ({id: p.id, scope: p.scope, name: p.name, list: [p]})),
    ...groups.map(group => ({id: group.id, scope: group.scope, name: group.name, group, list: entries.filter(p => p.group === group.id).sort(byPlace)}))];
  const nodeOf = (id?: string) => nodes.find(n => n.id === id || n.list.some(p => p.id === id));
  const placed = nodes.filter(n => rank(n.id) < Infinity).sort(byPlace);
  // What the person has not placed follows: projects that wait, run or are next, then the ones touched lately, then groups.
  // It keeps its order while the person works, and an opened quiet project joins its end.
  const active = alone.filter(p => order[p.id] === undefined && (p.weight || Date.now() - p.at < 14 * day))
    .sort((a, b) => b.weight - a.weight || b.at - a.at).slice(0, Math.max(0, 12 - placed.length));
  const here = nodeOf(project?.id);
  for (const id of [...active.map(p => p.id), ...groups.map(g => g.id), ...(here ? [here.id] : [])]) if (!held.current.includes(id)) held.current.push(id);
  const main = [...placed, ...held.current.flatMap(id => nodes.find(n => n.id === id && order[id] === undefined) ?? [])];
  // One kept under More shows at the end only while it is open.
  const shown = here && !main.includes(here) ? [...main, here] : main;
  const rest = nodes.filter(n => !shown.includes(n)).sort((a, b) => a.name.localeCompare(b.name));
  const ids = main.map(n => n.id);

  /** Opens a group's settings, or closes them. While they hold words that are not saved, they stay. */
  function setSettings(id?: string) {
    if (id === settings || !unsaved()) return set(id);
    if (id) show({text: 'Unsaved changes in ' + nodeOf(settings)!.name});
  }
  const canMove = (scope?: string) => !scope || !!workspace(scope)?.version && !workspace(scope)!.readOnly;
  const write = (body: object, id: string) => post('/api/projects', {operation: crypto.randomUUID(), ...body, ...(scopeOf(id) && {team: workspace(scopeOf(id))!.version})});
  const send = (next: Move) => {
    const {make, drop, into = [], order = {}} = next, bodies: [object, string][] = [];
    if (make) bodies.push([{action: 'group', operation: operationOf(make.id), name: make.name, projects: into.map(([id]) => id)}, make.id]);
    if (drop) bodies.push([{action: 'group', id: drop, remove: true}, drop]);
    if (!make) for (const [project, group] of into) bodies.push([{action: 'regroup', project, group}, project]);
    // Each place is kept where its project is: on this computer, or in the person's Oner Cloud. They go last: when
    // the rest is refused, the list stays as it was.
    for (const places of Map.groupBy(Object.entries(order).filter(([id]) => canMove(scopeOf(id))), ([id]) => scopeOf(id)).values()) bodies.push([{action: 'order', order: Object.fromEntries(places)}, places[0][0]]);
    return change(data => moved(data, next), async () => { for (const body of bodies) try { await write(...body); } catch (error) {
      throw body === bodies[0] ? error : new Error('Only a part of this was saved. ' + (error as Error).message); } }, bodies.length > 1);
  };
  // The first move keeps the list as it stands: from then on nothing comes or goes in it by itself.
  const standing: Order = placed.length ? {} : Object.fromEntries([...rest.map(n => [n.id, 'more']), ...ids.map((id, i) => [id, i + 1])]);
  const ranks = {...order, ...standing} as Record<string, Rank>;
  const failed = (error: unknown) => show({text: (error as Error).message, alert: true});
  /** Shows a move at once. With words for it the message offers Undo, which puts back what this move changed. */
  function move({order: places, ...rest}: Move, text?: string) {
    const next = {...rest, order: {...standing, ...places}};
    const back: Move = {order: Object.fromEntries(Object.keys(next.order).filter(id => id !== next.make?.id).map(id => [id, order[id] ?? null])), drop: next.make?.id,
      into: (next.into ?? []).map(([id]): [string, string | null] => [id, projectFor(id)?.group ?? null]).filter(([, group]) => group || !next.make)};
    send(next).then(() => text && show({text, undo: () => { show(null); send(back).catch(failed); }}), failed);
  }
  // The ranks in a group start from its own, so projects that leave it when a teammate deletes it stay near its place.
  const inGroup = (group: Node, list: string[], id: string) => ranked(list, id, ranks, typeof ranks[group.id] === 'number' ? Number(ranks[group.id]) : 1e6, 1 / (list.length + 1));
  const siblings = (id: string) => { const node = nodeOf(id); return node && node.id !== id ? node.list.map(p => p.id) : ids; };
  const beside = (list: string[], id: string, target: string, where: Where) => {
    const others = list.filter(other => other !== id), at = others.indexOf(target);
    return others.toSpliced(at < 0 ? others.length : where === 'before' ? at : at + 1, 0, id);
  };

  /** Whether a dragged project or group can land there; `more` is the end of the list, which keeps it out of sight. */
  function fits(id: string, target: string, where: Where) {
    const from = nodeOf(id), to = nodeOf(target), whole = from?.id === id;
    if (!from || id === target) return false;
    if (target === 'more') return whole;
    if (!to || where === 'into' && (target !== to.id || to === from)) return false;
    const enters = where === 'into' || to.id !== target;
    return !enters || !(whole && from.group) && scopeOf(id) === to.scope;
  }
  function put(id: string, target: string, where: Where) {
    if (!fits(id, target, where)) return;
    if (target === 'more') return hide(id);
    const from = nodeOf(id)!, to = nodeOf(target)!, left = from.id !== id && from;
    if (where === 'into') return to.group ? enter(id, to.id) : group([target, id]);
    if (to.id !== target) return move({order: inGroup(to, beside(to.list.map(p => p.id), id, target, where), id), into: to === left ? [] : [[id, to.id]]}, to === left ? undefined : 'Moved to ' + to.name);
    move({order: ranked(beside(ids, id, target, where), id, ranks), into: left ? [[id, null]] : []}, left ? 'Taken out of ' + left.name : undefined);
  }
  function enter(id: string, target: string) {
    const to = nodeOf(target)!;
    move({order: inGroup(to, [...to.list.map(p => p.id), id], id), into: [[id, target]]}, 'Moved to ' + to.name);
  }
  /** A new group of these projects in the place of the first; its settings open to name it. */
  function group(list: string[]) {
    const [first] = list, scope = scopeOf(first), from = nodeOf(first)!;
    const id = (scope ? 'team:' + scope + ':' : '') + 'g-' + crypto.randomUUID().replaceAll('-', '');
    const left = ids.filter(other => !list.includes(other)), at = ids.filter(other => other === from.id || !list.includes(other)).indexOf(from.id);
    move({make: {id, name: 'New group', scope, shared: !!scope, description: '', rules: {}, mine: true}, into: list.map(project => [project, id]),
      order: {...ranked(left.toSpliced(at < 0 ? left.length : from.id === first ? at : at + 1, 0, id), id, ranks), ...Object.fromEntries(list.map((project, i) => [project, 1e6 + i]))}}, 'Group made');
    if (!unsaved()) set(id);
  }
  /** Takes a project out of its group, to the place after it. */
  function leave(id: string) {
    const from = nodeOf(id)!;
    move({order: ranked(beside(ids, id, from.id, 'after'), id, ranks), into: [[id, null]]}, 'Taken out of ' + from.name);
  }
  const keep = (id: string) => move({order: ranked([...ids, id], id, ranks)});
  function hide(id: string) { move({order: {[id]: 'more'}}, 'Kept under More'); }
  function step(id: string, by: -1 | 1) {
    const list = siblings(id), target = list[list.indexOf(id) + by];
    if (list.includes(id) && target) put(id, target, by < 0 ? 'before' : 'after');
  }
  /** Deletes a group; its projects take its place in the list. The form that asked for it goes with the group, so the message says when it was refused. */
  function remove(id: string) {
    const node = nodeOf(id)!, inside = node.list.map(p => p.id), at = ids.indexOf(id);
    const list = ids.toSpliced(at, 1, ...inside);
    return send({drop: id, order: at < 0 || !placed.length ? Object.fromEntries(inside.map(project => [project, at < 0 ? 'more' : null])) :
      Object.fromEntries(list.map((other, i) => [other, i + 1]))}).catch(error => { failed(error); throw error; });
  }
  /** Changes what a group says for its projects; a rule given as null goes. */
  const edit = (id: string, {rules, ...said}: {name?: string; description?: string; rules?: Record<string, Rule | null>}) => change(data => ({...data, groups: data.groups?.map(g => g.id !== id ? g :
    {...g, ...said, rules: Object.fromEntries(Object.entries({...g.rules, ...rules}).filter((entry): entry is [string, Rule] => !!entry[1]))})}),
    () => write({action: 'group', id, ...said, rules}, id));
  return {main: shown, rest, all: entries as Entry[], nodeOf, siblings, isPlaced: (id: string) => ids.includes(id), canMove, fits, put, enter, group, leave, keep, hide, step, edit, remove, settings, setSettings};
}

const ShelfContext = createContext<ReturnType<typeof useShelfState>>(null!);
export const useShelf = () => useContext(ShelfContext);
export const ShelfProvider = ({children}: {children: ReactNode}) => <ShelfContext.Provider value={useShelfState()}>{children}</ShelfContext.Provider>;

/** What the mark on a project or a group says about the projects behind it. */
export function told(list: Entry[]) {
  const asks = list.reduce((sum, p) => sum + p.asks, 0);
  return asks ? asks + ' waiting on you' : list.some(p => p.live) ? 'Agent working' : '';
}
/** Where a project or a group is in the page, the first of these ids that is there, else More: for the focus and for what opens beside it. */
export const seat = (...ids: (string | undefined)[]) => [...ids.map(id => document.querySelector<HTMLElement>(`.o-left :is([data-project="${id}"],[data-group="${id}"])`)),
  document.querySelector<HTMLElement>('.o-left .o-rest')].find(row => row) ?? null;
export const Sign = ({list}: {list: Entry[]}) => told(list) ? <em className="o-sign" data-live={!list.some(p => p.asks) || undefined} role="img" aria-label={told(list)}/> : null;

/** A group's own logo, or the first logos inside it; with hardly any, its letter tells more than grey squares. */
export function Cover({node: {group, list}}: {node: Node}) {
  const logos = list.filter(p => p.logo?.src);
  return <i className="o-cover">{group!.logo?.src || logos.length < 2 ? <Portrait name={group!.name} logo src={group!.logo?.src}/> :
    <span className="o-logos">{[...logos, ...list.filter(p => !p.logo?.src)].slice(0, 4).map(p => <Mark key={p.id} id={p.id}/>)}</span>}</i>;
}

const type = 'text/oner-project';
let dragged = '';
// How long the pointer has rested on the middle of a project: two projects become a group, which teammates see, only on purpose.
let resting = {id: '', since: 0};
/** Drags a row and takes others: its edges put them beside it, its middle inside. */
export function useDrag(id: string, unfolded = false) {
  const {fits, put, nodeOf, canMove, step} = useShelf();
  const group = !!nodeOf(id)?.group && nodeOf(id)!.id === id;
  function where(event: DragEvent): Where | undefined {
    const {top, height} = event.currentTarget.getBoundingClientRect(), at = (event.clientY - top) / height;
    // Under the name of an unfolded group lie its projects, so its lower part means inside.
    const middle = at > .28 && (at < .72 || unfolded);
    if (!middle || resting.id !== id) resting = {id: middle ? id : '', since: Date.now()};
    if (middle && fits(dragged, id, 'into') && (group || Date.now() - resting.since > 350)) return 'into';
    const beside = at < .5 ? 'before' : 'after';
    return fits(dragged, id, beside) ? beside : undefined;
  }
  return {draggable: canMove(scopeOf(id)) || undefined, 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    onKeyDown: (event: KeyboardEvent) => {
      const by = ({ArrowUp: -1, ArrowDown: 1} as const)[event.key];
      if (!by || !event.altKey) return;
      event.preventDefault();
      const row = event.currentTarget as HTMLElement;
      step(id, by);
      // A row that changed its place in the page has lost the focus.
      requestAnimationFrame(() => { if (document.activeElement === document.body) row.focus(); });
    },
    onDragStart: (event: DragEvent) => { dragged = id; event.dataTransfer.setData(type, id); event.dataTransfer.effectAllowed = 'move'; },
    ...landing(where, to => put(dragged, id, to))};
}
/** The row shows where the dragged one would land, and that is where it lands. */
export function landing(where: (event: DragEvent) => Where | undefined, land: (where: Where) => void) {
  return {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const to = event.dataTransfer.types.includes(type) ? where(event) : undefined;
      if (!to) { delete event.currentTarget.dataset.over; return; }
      event.preventDefault();
      event.currentTarget.dataset.over = to;
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => { delete event.currentTarget.dataset.over; },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const to = event.currentTarget.dataset.over as Where | undefined;
      delete event.currentTarget.dataset.over;
      if (to && dragged) { event.preventDefault(); land(to); }
      dragged = '';
    }};
}
export const useMoreDrop = () => { const {fits, hide} = useShelf(); return landing(() => fits(dragged, 'more', 'into') ? 'into' : undefined, () => hide(dragged)); };

// A row and, where names show, the button that opens its menu: a right click has no touch and no keyboard on every system.
function Item({name, children}: {name?: string; children: ReactElement}) {
  return <div className="o-item">{children}{name !== undefined && <button type="button" className="o-act" aria-label={'More for ' + name} aria-haspopup="menu" onClick={event => {
    const {right: clientX, bottom: clientY} = event.currentTarget.getBoundingClientRect();
    event.currentTarget.parentElement!.querySelector('.o-proj')!.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX, clientY}));
  }}><Ellipsis size={18}/></button>}</div>;
}

export function ProjectLine({project: p, rail}: {project: Entry; rail?: boolean}) {
  const {project} = useProjects(), drag = useDrag(p.id);
  return <Item name={rail ? undefined : p.name}><Tip disabled={!rail && !told([p])} side="right" label={[rail && p.name, told([p])].filter(Boolean).join(' · ')}>
    <a className="o-proj" data-project={p.id} href={placePath({project: p.id, tab: 'today'})} aria-label={p.name} aria-current={p.id === project?.id ? 'page' : undefined} {...drag}>
      <Mark id={p.id}/><span>{p.name}</span><Sign list={[p]}/></a></Tip></Item>;
}

const Inside = ({node}: {node: Node}) => node.list.length ? <>{node.list.map(p => <ProjectLine key={p.id} project={p}/>)}</> : <p className="o-bare">Drag a project here, or move one from its menu</p>;

/** A group opens beside the rail, and in place where names show. */
function GroupLine({node, rail}: {node: Node; rail?: boolean}) {
  const {project} = useProjects(), {setSettings} = useShelf();
  const [unfolded, unfold] = useState(() => kept('group:' + node.id) === 'open');
  const drag = useDrag(node.id, !rail && unfolded);
  const count = node.list.length + (node.list.length === 1 ? ' project' : ' projects'), here = node.list.some(p => p.id === project?.id);
  const face = (shut: boolean) => ({type: 'button' as const, className: 'o-proj', 'data-group': node.id, 'data-here': here && shut || undefined, 'aria-label': [node.name, count, told(node.list)].filter(Boolean).join(', '), ...drag});
  if (rail) return <Item><Pop side="right" align="start" className="o-fly" label={node.name} tip={[node.name, told(node.list) || count].join(' · ')}
    trigger={<button {...face(true)}><Cover node={node}/><Sign list={node.list}/></button>}>{close => <div onClick={event => { if ((event.target as Element).closest('a[href]')) close(); }}>
      <header><h2>{node.name}</h2><button type="button" className="o-act" aria-label="Group settings" onClick={() => { close(); setSettings(node.id); }}><Settings2 size={17}/></button></header>
      <div className="o-list"><Inside node={node}/></div></div>}</Pop></Item>;
  return <div className="o-nest"><Item name={node.name}><Tip disabled={unfolded || !told(node.list)} side="right" label={told(node.list)}><button {...face(!unfolded)} aria-expanded={unfolded} onClick={() => { kept('group:' + node.id, unfolded ? '' : 'open'); unfold(!unfolded); }}>
    <Cover node={node}/><span>{node.name}</span>{!unfolded && <Sign list={node.list}/>}<ChevronRight size={15}/></button></Tip></Item>
    {unfolded && <div role="group" aria-label={node.name}><Inside node={node}/></div>}</div>;
}

export const Line = ({node, rail}: {node: Node; rail?: boolean}) => node.group ? <GroupLine node={node} rail={rail}/> : <ProjectLine project={node.list[0]} rail={rail}/>;
