// What each property of a record is, in one place: its sign, its values, their order and what a pick does. The menu, the
// record, the bar for picked rows and the keys all read it, so a property looks and works the same wherever it is changed.
import type { ReactNode } from 'react';
import { isDocument, kinds, priorities, priorityLevel } from '../project-model.mjs';
import { useDesk } from './desk';
import { useSections } from './documents';
import { Glyph, Priority, Sign } from './glyphs';
import { pathName, type Branch } from './parts';
import { cap, current, useProjects, type RecordItem } from './model';
import { Initial, Kind, Mark } from './rows';
import { Status, statusGroups } from './status';

/** In a tree `depth` says how deep a row is and `inside` where it stands; one that is `sought` shows only to a search. */
export type Option = {value: string; label: string; icon?: ReactNode; words?: string; digit?: string; depth?: number; inside?: string; sought?: boolean};
export type Field = {key: string; label: string; letter?: string; value: string; text: string; icon: ReactNode; empty: string; groups: Option[][]; set: (value: string) => void; find?: boolean; custom?: boolean};
const mixed = '-';
export const partOption = (part: Branch): Option => ({value: part.id, label: part.name, icon: <Sign part={part}/>, depth: part.path.length - 1, inside: pathName(part.path.at(-2)), sought: !!part.parent && !part.features});

/** The people every one of these records can be given to: those who see it. */
function useShared(list: RecordItem[]) {
  const {readers, projectFor} = useProjects();
  return list.map(i => readers(i.scope, projectFor(i.project), !!i.visibleTo)).reduce((shared, names) => shared.filter(name => names.includes(name)));
}

export function useFields(list: RecordItem[], done?: () => void) {
  const {items, roster, projectLabel, projectFor, subtasks, parentOf, maps} = useProjects();
  const {set, patch, isMe, writable} = useDesk();
  const names = useShared(list).toSorted((a, b) => Number(isMe(b)) - Number(isMe(a)));
  const [item] = list, sections = useSections(item.project);
  const shared = (of: (i: RecordItem) => string) => list.every(i => of(i) === of(item)) ? of(item) : mixed;
  function field(key: string, label: string, value: string, icon: (value: string) => ReactNode, groups: Option[][], more: Partial<Field> = {}): Field {
    const picked = groups.flat().find(o => o.value === value);
    return {key, label, value, groups, empty: label, text: value === mixed ? 'Mixed' : value ? picked?.label ?? value : '', icon: icon(value === mixed ? '' : value),
      set: next => { void set(list, key, next); done?.(); }, ...more};
  }
  const options = (values: string[], icon?: (value: string) => ReactNode): Option[] => values.map(value => ({value, label: cap(value), icon: icon?.(value)}));

  const state = shared(i => i.status), groups = statusGroups(state), at = groups.flat();
  const status = field('status', 'Status', state, value => <Status value={value || 'Backlog'}/>, groups.map(values => values.map(value => ({value, label: value, icon: <Status value={value}/>, digit: String(at.indexOf(value) + 1)}))), {letter: 'S'});
  const priority = field('priority', 'Priority', shared(i => priorityLevel(i.priority) ?? ''), value => <Priority value={value}/>,
    [priorities.map((value, n) => ({value, label: value, icon: <Priority value={value}/>, digit: String(n + 1)})), [{value: '', label: 'No priority', icon: <Priority value=""/>, digit: '0'}]], {letter: 'P', empty: 'Set priority'});
  // Whoever had it before the project was shown to fewer keeps their name on it.
  const inside = (name: string) => roster(item.scope).includes(name), face = (name: string) => inside(name) ? <Initial name={name} scope={item.scope}/> : <Glyph name="person"/>;
  const assignee = field('assignee', 'Assignee', shared(i => i.assignee ?? ''), face, [options(names, face).map((o, n) => ({...o, digit: n < 9 ? String(n + 1) : undefined})), [{value: '', label: 'Nobody', icon: <Glyph name="person"/>, digit: '0'}]], {letter: 'A', empty: 'Assign', find: names.length > 8});
  if (assignee.value && assignee.value !== mixed && !inside(assignee.value)) assignee.text = 'Outside team';

  // A team record moves only among the projects of its own workspace.
  const places = writable.filter(p => !item.scope || p.scope === item.scope), here = projectFor(item.project);
  const place = (p: typeof places[number]): Option => ({value: p.id, label: projectLabel(p, places), icon: <Mark id={p.id}/>, words: p.workspace});
  // The neighbours in its group come first: a task is most often moved between those.
  const near = places.filter(p => here?.group ? p.group === here.group : p === here);
  const project = field('project', 'Project', shared(i => i.project), id => id ? <Mark id={id}/> : <Glyph name="folder"/>, [near.map(place), places.filter(p => !near.includes(p)).map(place)].filter(group => group.length), {letter: 'M', find: true, empty: 'Choose project'});
  if (project.value !== mixed && (!here || !places.includes(here))) project.text = here ? projectLabel(here) : 'Unavailable project';

  const scoped = items.filter(i => i.scope === item.scope && i.project === item.project && current(i));
  const plans = [...new Set([...scoped.flatMap(i => i.plan || []), ...list.flatMap(i => i.plan || [])])];
  const clear = (value: string, label: string): Option[][] => value ? [[{value: '', label, icon: <Glyph name="none"/>}]] : [];
  const planned = shared(i => i.plan ?? ''), plan = field('plan', 'Plan', planned, () => <Glyph name="plan"/>, [plans.map(value => ({value, label: value, icon: <Glyph name="plan"/>})), ...clear(planned, 'No plan')], {find: true, custom: true, empty: 'Add to a plan'});

  const below = new Set(list.flatMap(i => [i, ...subtasks(i)])), main = parentOf(item);
  const mains = scoped.filter(i => i.id && !below.has(i) && !isDocument(i.kind));
  if (main && !mains.includes(main)) mains.unshift(main);
  const parent = shared(i => i.parentId ?? '');
  const parentId = field('parentId', 'Main task', parent, () => <Glyph name="main"/>, [mains.map(i => ({value: i.id, label: i.title, icon: <Status value={i.status}/>, words: i.id})), ...clear(parent, 'No main task')], {find: true, empty: 'Make it a subtask'});

  const shelf = shared(i => i.groupTitle ?? '');
  const section = field('groupTitle', 'Section', shelf, () => <Glyph name="folder"/>, [sections.list.map(value => ({value, label: value, icon: <Glyph name="folder"/>})), ...clear(shelf, 'No section')], {find: true, custom: true, empty: 'Put in a section', set: name => { sections.file(list, name); done?.(); }});

  const type = shared(i => i.kind), art = (value: string) => value ? <Kind kind={value} size={20}/> : <Glyph name="kind"/>;
  const kind = field('kind', 'Type', type, art, [options(kinds, art)]);
  // A plan and a main task belong to one project.
  const together = list.every(i => i.scope === item.scope && i.project === item.project);
  const map = together ? maps.get(item.project) : undefined, parts = map ? map.parts(item) : [];
  const first = map ? shared(i => map.parts(i)[0]?.id ?? '') : '', part = map?.byId.get(first);
  const choices = map ? map.all.map(partOption) : [];
  const about = map ? field('parts', 'Part', first, () => <Sign part={part || undefined}/>, [choices, ...clear(first, 'No part')], {
    text: first === mixed ? 'Mixed' : part?.name ?? 'No part', find: choices.length > 8, set: id => {
      void patch(list, i => ({parts: id ? [id, ...map.parts(i).slice(1).map(p => p.id).filter(other => other !== id)] : []}), id ? 'Part changed' : 'Part cleared');
      done?.();
    }}) : undefined;
  const touches = parts.slice(1), free = choices.filter(o => !parts.some(p => p.id === o.value));
  const add = parts.length && parts.length < 12 && free.length ? field('touch', 'Also touches', '', () => <Glyph name="add"/>, [free], {
    find: choices.length > 8, empty: 'Add a part', set: id => void patch([item], {parts: [...parts.map(p => p.id), id]}, 'Part added')}) : undefined;
  return {status, priority, assignee, project, about, touches, add, plan: together ? plan : undefined, parentId: together ? parentId : undefined, section: sections.editable ? section : undefined, kind};
}
export type Fields = ReturnType<typeof useFields>;
