// A project's documents in their sections, which people and agents name, order and fill.
import { useRef, type DragEvent } from 'react';
import { Ellipsis, Plus } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { away } from './controls';
import { age, paper, useDesk } from './desk';
import { Calm, Fold, Row, Section, useBelow } from './list';
import { archived, place, placePath, recordKey, useProjects, type RecordItem } from './model';
import { Mark } from './rows';
import { change, post } from './store';

/** The sections of a project's documents and what a person does to them; none where the server does not keep them. */
export function useSections(id?: string) {
  const {items, projectFor, workspace} = useProjects(), {writable, show, set, patch, setNaming} = useDesk();
  const project = projectFor(id ?? ''), inside = items.filter(i => i.project === id && paper(i));
  // A document just moved to a new section names it before the server does.
  const list = [...new Set([...project?.sections ?? [], ...inside.flatMap(i => !archived(i) && i.groupTitle || [])])];
  const editable = !!project?.sections && writable.includes(project);
  const failed = (error: unknown) => show({text: (error as Error).message, alert: true});
  function write(sections: string[], renamed: Record<string, string | null> = {}) {
    // An Undo offered earlier knows the sections as they were before this.
    show(null);
    return change(data => ({...data,
      projects: data.projects.map(p => p.id === id ? {...p, sections} : p),
      items: data.items.map(i => i.project === id && paper(i) && i.groupTitle && Object.hasOwn(renamed, i.groupTitle) ? {...i, groupTitle: renamed[i.groupTitle] ?? undefined} : i)}),
      () => post('/api/projects', {action: 'sections', project: id, sections, renamed, ...(project!.scope && {team: workspace(project!.scope)!.version})}));
  }
  /** A new section at the end, with these documents in it; its name is there to be written over. */
  function add(papers: RecordItem[] = []) {
    let name = 'New section';
    for (let n = 2; list.includes(name); n++) name = 'New section ' + n;
    write([...list, name]).then(() => { if (papers.length) void set(papers, 'groupTitle', name); }, failed);
    setNaming(name);
  }
  function rename(from: string, to: string) {
    if (!to || to === from) return;
    if (list.includes(to)) return show({text: 'There is already a section ' + to, alert: true});
    const next = list.map(name => name === from ? to : name);
    write(next, {[from]: to}).then(() => from.startsWith('New section') || show({text: 'Renamed to ' + to, undo: () => void write(list, {[to]: from}).catch(failed)}), failed);
  }
  function remove(name: string) {
    const papers = inside.filter(i => i.groupTitle === name);
    write(list.filter(other => other !== name), {[name]: null}).then(() => show({text: name + ' deleted' + (papers.length ? ', its documents stay' : ''), undo: () =>
      void write(list).then(() => patch(papers.map(i => ({...i, groupTitle: undefined})), {groupTitle: name})).catch(failed)}), failed);
  }
  /** Puts a section right before another one, or after it. */
  function move(name: string, target: string, after: boolean) {
    const rest = list.filter(other => other !== name);
    const next = rest.toSpliced(rest.indexOf(target) + Number(after), 0, name);
    if (next.some((other, at) => other !== list[at])) write(next).catch(failed);
  }
  return {list, editable, add, rename, remove, move};
}
type Sections = ReturnType<typeof useSections>;

function Rename({name, rename}: {name: string; rename: Sections['rename']}) {
  const {setNaming} = useDesk(), left = useRef(false);
  function leave(to: string) {
    if (left.current) return;
    left.current = true;
    setNaming(undefined);
    rename(name, to.trim());
    // The field is gone, so the keyboard goes on from the section it named.
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      [name, to.trim()].map(named => document.querySelector<HTMLElement>(`.o-section > h2 > [aria-label="More for ${CSS.escape(named)}"]`)).find(button => button)?.focus();
    });
  }
  return <input className="o-rename" aria-label="Section name" defaultValue={name} maxLength={200} autoFocus onFocus={event => event.target.select()} onBlur={event => leave(event.target.value)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') leave(event.currentTarget.value);
      if (event.key === 'Escape') { event.stopPropagation(); leave(name); }
    }}/>;
}

function SectionMenu({name, sections: {list, remove, move}}: {name: string; sections: Sections}) {
  const {setNaming} = useDesk(), at = list.indexOf(name);
  const act = (label: string, run: () => void) => <Menu.Item className="option" onClick={run}>{label}</Menu.Item>;
  return <Menu.Root modal={false}><Menu.Trigger render={<button type="button" className="o-act" aria-label={'More for ' + name}><Ellipsis size={18}/></button>}/>
    <Menu.Portal><Menu.Positioner className="overlay" align="start" sideOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu" finalFocus={() => !away()}>
      {act('Rename', () => setNaming(name))}
      {at > 0 && act('Move up', () => move(name, list[at - 1], false))}
      {at < list.length - 1 && act('Move down', () => move(name, list[at + 1], true))}
      <Menu.Separator className="o-line"/>{act('Delete section', () => remove(name))}
    </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}

const type = 'text/oner-section';
let dragged = '';
/** One section: its heading drags it among the others, and a document dropped anywhere on it moves in. */
function Part({name, papers, sections}: {name: string; papers: RecordItem[]; sections: Sections}) {
  const {items} = useProjects(), {naming, set} = useDesk(), {list, editable, rename, move} = sections;
  function where(event: DragEvent) {
    if (event.dataTransfer.types.includes('text/oner')) return 'into';
    if (!name || name === dragged || !event.dataTransfer.types.includes(type)) return;
    const {top, height} = event.currentTarget.getBoundingClientRect();
    return event.clientY < top + height / 2 ? 'before' : 'after';
  }
  const drop = editable && {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const to = where(event);
      if (!to) return;
      event.preventDefault();
      event.currentTarget.dataset.over = to;
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) delete event.currentTarget.dataset.over; },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const to = where(event);
      delete event.currentTarget.dataset.over;
      if (!to) return;
      event.preventDefault();
      if (to !== 'into') return move(dragged, name, to === 'after');
      const item = items.find(i => recordKey(i) === event.dataTransfer.getData('text/oner'));
      if (item) void set([item], 'groupTitle', name);
    }};
  const named = editable && !!name, writes = named && naming === name;
  // The menu stays while the name is written: one that is gone cannot hand the keyboard to it.
  return <section className="o-section o-paper" {...drop}><h2 draggable={named && !writes || undefined} onDragStart={event => { dragged = name; event.dataTransfer.setData(type, name); event.dataTransfer.effectAllowed = 'move'; }}
      onContextMenu={event => { const menu = !writes && event.currentTarget.querySelector('button'); if (menu) { event.preventDefault(); menu.click(); } }}>
      {writes ? <Rename name={name} rename={rename}/> : <span>{name || (list.length ? 'No section' : 'Documents')}</span>}{!writes && !!papers.length && <small>{papers.length}</small>}{named && <SectionMenu name={name} sections={sections}/>}</h2>
    {papers.length ? <Fold items={papers} shown={30}>{i => <Row key={recordKey(i)} item={i} plain loose={editable} end={<small title="Last changed">{age(i.updatedAt)}</small>}/>}</Fold> :
      <p className="o-bare">Drag a document here, or move one from its menu</p>}</section>;
}

export function Documents() {
  const below = useBelow();
  const {project, items, projectFor} = useProjects();
  const {here, theirs} = useDesk();
  const sections = useSections(project?.id);
  const papers = items.filter(i => paper(i) && !archived(i) && here(i) && (!place.person || theirs(i) || i.creator === place.person));
  if (!papers.length && !(sections.list.length && !place.person)) return <Calm title="No documents yet" text="Add one below."/>;
  if (!project) {
    const groups = [...Map.groupBy(papers, i => i.project)];
    return (below ? groups : groups.slice(0, 8)).map(([id, list]) => <Section key={id} count={list.length} title={<a href={placePath({...place, project: id})}><Mark id={id}/>{projectFor(id)?.name ?? 'Unavailable project'}</a>}>
      <Fold items={list} shown={5}>{i => <Row key={recordKey(i)} item={i} plain end={<small title="Last changed">{age(i.updatedAt)}</small>}/>}</Fold></Section>);
  }
  const inside = Map.groupBy(papers, i => i.groupTitle || '');
  return <>{[...sections.list, ''].filter(name => inside.has(name) || name && !place.person).map(name => <Part key={name} name={name} papers={inside.get(name) ?? []} sections={sections}/>)}
    {sections.editable && !place.person && <button type="button" className="o-more o-add" onClick={() => sections.add()}><Plus size={15}/>New section</button>}</>;
}
